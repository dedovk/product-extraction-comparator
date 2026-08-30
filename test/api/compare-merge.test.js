import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed, iMaxiShop } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

function itemCount(groups) {
    return groups.reduce((total, group) => total + group.items.length, 0)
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
            itemsToAdd: changes.added,
            itemsToRemove: changes.removed,
            itemsToUpdate: changes.updated,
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
    assert.equal(itemCount(comparison.data.added), 1)
    assert.equal(itemCount(comparison.data.removed), 1)
    assert.equal(itemCount(comparison.data.updated), 1)
    assert.equal(comparison.data.updated[0].items[0].previousVendorCode, '001')
    assert.equal(comparison.data.updated[0].items[0].previousEffectiveAvailable, false)
    assert.equal(comparison.data.updated[0].items[0].hadManualAvailabilityOverride, true)

    const merged = await applyChanges(server, workspace.id, comparison.data)
    assert.equal(merged.status, 200)
    const items = merged.data.workspace.groups.flatMap((group) => group.items)
    const itemA = items.find((item) => item.id === 'item-a')
    const itemC = items.find((item) => item.id === 'item-c')

    assert.deepEqual(items.map((item) => item.id).sort(), ['item-a', 'item-c'])
    assert.equal(itemA.vendorCode, '009')
    assert.equal(itemA.available, false)
    assert.equal(itemA.sourceAvailable, true)
    assert.equal(itemA.manualAvailable, false)
    assert.match(itemA.xml, /available="false"/)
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
        added: [],
        removed: [],
        updated: statusComparison.data.updated,
    })
    const updatedA = statusMerged.data.workspace.groups.flatMap((group) => group.items)
        .find((item) => item.id === 'item-a')
    assert.equal(updatedA.available, false)
    assert.equal(updatedA.sourceAvailable, false)
    assert.equal(updatedA.manualAvailable, null)
    assert.match(updatedA.xml, /available="false"/)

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
    assert.deepEqual(comparison.data, { added: [], removed: [], updated: [] })
})
