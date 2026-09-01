import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed, iMaxiShop } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

function itemCount(groups) {
    return groups.reduce((total, group) => total + group.items.length, 0)
}

function itemIds(groups) {
    return groups.flatMap((group) => group.items.map((item) => item.id))
}

function assertXmlFree(value) {
    if (!value || typeof value !== 'object') return
    assert.equal(Object.prototype.hasOwnProperty.call(value, 'xml'), false)
    for (const nestedValue of Object.values(value)) assertXmlFree(nestedValue)
}

async function readStoredWorkspace(server) {
    const jsonFile = (await server.listDatabaseFiles()).find((fileName) => fileName.endsWith('.json'))
    return JSON.parse(await server.readDatabaseFile(jsonFile))
}

async function compareFile(server, workspaceId, xml) {
    return server.request(`/api/workspaces/compare-file?workspaceId=${encodeURIComponent(workspaceId)}`, {
        body: xml,
        headers: { 'Content-Type': 'application/xml' },
        method: 'POST',
    })
}

async function applyChanges(server, workspaceId, changes) {
    return server.request('/api/workspaces/update', {
        body: JSON.stringify({
            workspaceId,
            comparisonId: changes.comparisonId,
            baseRevision: changes.baseRevision,
            selectedItemIds: {
                added: itemIds(changes.added),
                removed: itemIds(changes.removed),
                updated: itemIds(changes.updated),
            },
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
}

test('compares and merges added, removed and updated products', async (t) => {
    const server = await createTestServer(t)
    const baseFeed = createFeed({
        ...iMaxiShop,
        offers: [
            { id: 'item-a', available: true, name: 'Item A', vendorCode: '001' },
            { id: 'item-b', available: false, name: 'Item B', vendorCode: '002' },
        ],
    })
    const workspace = await importFeed(server, 'compare test', baseFeed)
    await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-a', isAvailable: false, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    const nextFeed = createFeed({
        ...iMaxiShop,
        offers: [
            { id: 'item-a', available: true, name: 'Item A', vendorCode: '009' },
            { id: 'item-c', available: true, name: 'Item C', vendorCode: '003' },
        ],
    })
    const comparison = await compareFile(server, workspace.id, nextFeed)

    assert.equal(comparison.status, 200)
    assertXmlFree(comparison.data)
    assert.equal(comparison.data.comparisonId, 'test-comparison-1')
    assert.equal(comparison.data.baseRevision, 2)
    assert.equal(itemCount(comparison.data.added), 1)
    assert.equal(itemCount(comparison.data.removed), 1)
    assert.equal(itemCount(comparison.data.updated), 1)
    assert.equal(comparison.data.updated[0].items[0].previousVendorCode, '001')
    assert.equal(comparison.data.updated[0].items[0].previousEffectiveAvailable, false)
    assert.equal(comparison.data.updated[0].items[0].hadManualAvailabilityOverride, true)
    assert.equal('xml' in comparison.data.added[0].items[0], false)
    assert.equal('xml' in comparison.data.updated[0].items[0], false)
    assert.equal('xml' in comparison.data.removed[0].items[0], false)

    const merged = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(merged.status, 200)
    assertXmlFree(merged.data)
    assert.equal(merged.data.workspace.revision, 3)
    const items = merged.data.workspace.groups.flatMap((group) => group.items)
    const itemA = items.find((item) => item.id === 'item-a')
    const itemC = items.find((item) => item.id === 'item-c')

    assert.deepEqual(items.map((item) => item.id).sort(), ['item-a', 'item-c'])
    assert.equal(itemA.vendorCode, '009')
    assert.equal(itemA.available, false)
    assert.equal(itemA.sourceAvailable, true)
    assert.equal(itemA.manualAvailable, false)
    assert.equal('xml' in itemA, false)
    assert.equal(itemA.isNew, false)
    assert.equal(itemC.isNew, true)
    for (const item of items) {
        assert.equal('matchedItemId' in item, false)
        assert.equal('previousAvailable' in item, false)
    }

    const statusFeed = createFeed({
        ...iMaxiShop,
        offers: [
            { id: 'item-a', available: false, name: 'Item A', vendorCode: '009' },
            { id: 'item-c', available: true, name: 'Item C', vendorCode: '003' },
        ],
    })
    const statusComparison = await compareFile(server, workspace.id, statusFeed)
    assert.equal(itemCount(statusComparison.data.updated), 1)
    assert.equal(statusComparison.data.updated[0].items[0].previousAvailable, true)

    const statusMerged = await applyChanges(server, workspace.id, {
        comparisonId: statusComparison.data.comparisonId,
        baseRevision: statusComparison.data.baseRevision,
        added: [],
        removed: [],
        updated: statusComparison.data.updated,
    })
    const updatedA = statusMerged.data.workspace.groups.flatMap((group) => group.items)
        .find((item) => item.id === 'item-a')
    assert.equal(updatedA.available, false)
    assert.equal(updatedA.sourceAvailable, false)
    assert.equal(updatedA.manualAvailable, null)
    assert.equal('xml' in updatedA, false)

    const storedItemA = (await readStoredWorkspace(server)).groups
        .flatMap((group) => group.items)
        .find((item) => item.id === 'item-a')
    assert.match(storedItemA.xml, /available="false"/)

    const logs = await server.request(`/api/workspaces/${workspace.id}/logs`)
    assert.equal(logs.status, 200)
    assert.equal(logs.data.logs.length, 2)
    assert.deepEqual(
        [logs.data.logs[1].addedCount, logs.data.logs[1].updatedCount, logs.data.logs[1].removedCount],
        [1, 1, 1],
    )
})

test('matches incoming name against stored name_ua even when IDs differ', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'translated name', createFeed({
        offers: [{ id: 'old-id', available: true, name: 'Old name', name_ua: 'Спільна назва' }],
    }))
    const incomingFeed = createFeed({
        offers: [{ id: 'new-id', available: false, name: 'Спільна назва' }],
    })
    const comparison = await compareFile(server, workspace.id, incomingFeed)

    assert.equal(itemCount(comparison.data.added), 0)
    assert.equal(itemCount(comparison.data.removed), 0)
    assert.equal(itemCount(comparison.data.updated), 1)
    assert.equal(comparison.data.updated[0].items[0].matchedItemId, 'old-id')

    const merged = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(merged.status, 200)
    const mergedItem = merged.data.workspace.groups[0].items[0]
    assert.equal(mergedItem.id, 'old-id')
    assert.equal(mergedItem.available, false)
})

test('does not report a manual override as a supplier update', async (t) => {
    const server = await createTestServer(t)
    const feed = createFeed({ offers: [{ id: 'item-1', available: true }] })
    const workspace = await importFeed(server, 'manual status', feed)
    await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-1', isAvailable: false, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    const comparison = await compareFile(server, workspace.id, feed)
    assert.deepEqual(comparison.data, {
        comparisonId: 'test-comparison-1',
        baseRevision: 2,
        added: [],
        removed: [],
        updated: [],
    })
})

test('rejects a stale comparison after a manual availability change', async (t) => {
    const server = await createTestServer(t)
    const originalFeed = createFeed({ offers: [{ id: 'item-1', available: true, name: 'Item 1' }] })
    const workspace = await importFeed(server, 'stale comparison', originalFeed)
    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: [{ id: 'item-1', available: false, name: 'Item 1' }],
    }))

    assert.equal(comparison.data.baseRevision, 1)
    await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-1', isAvailable: false, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    const staleMerge = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(staleMerge.status, 409)
    assert.equal(staleMerge.data.code, 'WORKSPACE_CHANGED')
    assert.equal(staleMerge.data.currentRevision, 2)

    const stored = await server.request(`/api/workspaces/${workspace.id}`)
    const item = stored.data.workspace.groups[0].items[0]
    assert.equal(stored.data.workspace.revision, 2)
    assert.equal(item.available, false)
    assert.equal(item.manualAvailable, false)
})

test('applies a large indexed update batch without persisting comparison metadata', async (t) => {
    const server = await createTestServer(t)
    const offers = Array.from({ length: 250 }, (_, index) => ({
        id: `item-${index}`,
        available: true,
        name: `Item ${index}`,
    }))
    const workspace = await importFeed(server, 'indexed merge', createFeed({ offers }))
    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: offers.map((offer) => ({ ...offer, available: false })),
    }))

    assert.equal(itemCount(comparison.data.updated), 250)
    const merged = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(merged.status, 200)
    assert.equal(merged.data.workspace.revision, 2)

    const items = merged.data.workspace.groups.flatMap((group) => group.items)
    assert.equal(items.length, 250)
    assert.equal(items.every((item) => item.available === false && item.sourceAvailable === false), true)
    assert.equal(items.every((item) => !('matchedItemId' in item)), true)
})

test('rejects duplicate update targets before changing the workspace', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'duplicate target', createFeed({
        offers: [{ id: 'item-1', available: true, name: 'Item 1' }],
    }))
    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: [{ id: 'item-1', available: false, name: 'Item 1' }],
    }))
    const invalidMerge = await server.request('/api/workspaces/update', {
        body: JSON.stringify({
            workspaceId: workspace.id,
            comparisonId: comparison.data.comparisonId,
            baseRevision: comparison.data.baseRevision,
            selectedItemIds: {
                added: [],
                removed: [],
                updated: ['item-1', 'item-1'],
            },
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    assert.equal(invalidMerge.status, 400)
    const stored = await server.request(`/api/workspaces/${workspace.id}`)
    assert.equal(stored.data.workspace.revision, 1)
    assert.equal(stored.data.workspace.groups[0].items[0].available, true)
})

test('migrates a legacy workspace at revision zero on its first merge', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'legacy revision', createFeed({
        offers: [{ id: 'item-1', available: true, name: 'Item 1' }],
    }))
    const jsonFile = (await server.listDatabaseFiles()).find((fileName) => fileName.endsWith('.json'))
    const storedWorkspace = JSON.parse(await server.readDatabaseFile(jsonFile))
    delete storedWorkspace.revision
    await server.writeDatabaseFile(jsonFile, JSON.stringify(storedWorkspace, null, 2))

    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: [{ id: 'item-1', available: false, name: 'Item 1' }],
    }))
    assert.equal(comparison.data.baseRevision, 0)

    const merged = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(merged.status, 200)
    assert.equal(merged.data.workspace.revision, 1)
    assert.equal(merged.data.workspace.groups[0].items[0].available, false)
})

test('serializes concurrent merges and accepts only one matching revision', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'concurrent merge', createFeed({
        offers: [{ id: 'item-1', available: true, name: 'Item 1' }],
    }))
    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: [{ id: 'item-1', available: false, name: 'Item 1' }],
    }))

    const results = await Promise.all([
        applyChanges(server, workspace.id, comparison.data),
        applyChanges(server, workspace.id, comparison.data),
    ])
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409])
    const conflict = results.find((result) => result.status === 409)
    assert.equal(['COMPARISON_EXPIRED', 'WORKSPACE_CHANGED'].includes(conflict.data.code), true)

    const stored = await server.request(`/api/workspaces/${workspace.id}`)
    assert.equal(stored.data.workspace.revision, 2)
    assert.equal(stored.data.workspace.groups[0].items[0].available, false)
})

test('rejects an expired server-side comparison session', async (t) => {
    let currentTime = new Date('2026-08-30T10:00:00.000Z')
    const server = await createTestServer(t, { now: () => currentTime })
    const workspace = await importFeed(server, 'expired comparison', createFeed({
        offers: [{ id: 'item-1', available: true, name: 'Item 1' }],
    }))
    const comparison = await compareFile(server, workspace.id, createFeed({
        offers: [{ id: 'item-1', available: false, name: 'Item 1' }],
    }))

    currentTime = new Date('2026-08-30T10:16:00.000Z')
    const expiredMerge = await applyChanges(server, workspace.id, comparison.data)

    assert.equal(expiredMerge.status, 409)
    assert.equal(expiredMerge.data.code, 'COMPARISON_EXPIRED')
    const stored = await server.request(`/api/workspaces/${workspace.id}`)
    assert.equal(stored.data.workspace.revision, 1)
    assert.equal(stored.data.workspace.groups[0].items[0].available, true)
})
