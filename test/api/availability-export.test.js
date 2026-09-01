import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

test('manual availability updates JSON item XML but not the original feed file', async (t) => {
    const server = await createTestServer(t)
    const feed = createFeed({ offers: [{ id: 'item-1', available: true }] })
    const workspace = await importFeed(server, 'availability test', feed)
    const [jsonFile, xmlFile] = (await server.listDatabaseFiles()).sort()

    const changed = await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-1', isAvailable: false, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(changed.status, 200)
    assert.equal(changed.data.item.available, false)
    assert.equal(changed.data.item.sourceAvailable, true)
    assert.equal(changed.data.item.manualAvailable, false)
    assert.equal('xml' in changed.data.item, false)

    const storedWorkspace = JSON.parse(await server.readDatabaseFile(jsonFile))
    assert.equal(storedWorkspace.groups[0].items[0].available, false)
    assert.match(storedWorkspace.groups[0].items[0].xml, /available="false"/)
    assert.match(await server.readDatabaseFile(xmlFile), /available="true"/)

    const restored = await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-1', isAvailable: true, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(restored.data.item.manualAvailable, null)
    assert.equal(restored.data.item.available, true)
})

test('exports current stored item XML and only selected products', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'export test', createFeed({
        offers: [
            { id: 'item-a', available: true },
            { id: 'item-b', available: true },
        ],
    }))
    await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-a', isAvailable: false, workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    const exported = await server.request('/api/workspaces/export', {
        body: JSON.stringify({ itemIds: ['item-a'], workspaceId: workspace.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(exported.status, 200)
    assert.match(exported.data, /id="item-a" available="false"/)
    assert.doesNotMatch(exported.data, /item-b/)
})

test('exports incoming XML for a new item that is not merged yet', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'new export', createFeed({
        offers: [{ id: 'stored-item' }],
    }))
    const comparison = await server.request(`/api/workspaces/compare-file?workspaceId=${workspace.id}`, {
        body: createFeed({ offers: [{ id: 'new-item', name: 'New item' }] }),
        headers: { 'Content-Type': 'application/xml' },
        method: 'POST',
    })
    const exported = await server.request('/api/workspaces/export', {
        body: JSON.stringify({
            comparisonId: comparison.data.comparisonId,
            itemIds: ['new-item'],
            workspaceId: workspace.id,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    assert.equal(exported.status, 200)
    assert.match(exported.data, /id="new-item"/)
    assert.doesNotMatch(exported.data, /stored-item/)
})

test('validates availability and export requests', async (t) => {
    const server = await createTestServer(t)

    const availability = await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-1', isAvailable: 'false', workspaceId: 'missing' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    const exported = await server.request('/api/workspaces/export', {
        body: JSON.stringify({ itemIds: [], workspaceId: 'missing' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    assert.equal(availability.status, 400)
    assert.equal(exported.status, 400)
})
