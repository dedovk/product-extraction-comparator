import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

test('isolates workspaces with identical names by stable ID', async (t) => {
    const server = await createTestServer(t)
    const first = await importFeed(server, 'same name', createFeed({
        offers: [{ id: 'item-a', available: true }],
    }))
    const second = await importFeed(server, 'same name', createFeed({
        offers: [{ id: 'item-b', available: true }],
    }))

    assert.notEqual(first.id, second.id)

    const availability = await server.request('/api/items/availability', {
        body: JSON.stringify({ id: 'item-b', isAvailable: false, workspaceId: second.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(availability.status, 200)

    const firstResult = await server.request(`/api/workspaces/${first.id}`)
    const secondResult = await server.request(`/api/workspaces/${second.id}`)
    assert.equal(firstResult.data.workspace.groups[0].items[0].available, true)
    assert.equal(secondResult.data.workspace.groups[0].items[0].available, false)

    const exported = await server.request('/api/workspaces/export', {
        body: JSON.stringify({ itemIds: ['item-b'], workspaceId: second.id }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(exported.status, 200)
    assert.match(exported.data, /id="item-b" available="false"/)
    assert.doesNotMatch(exported.data, /item-a/)

    const deleted = await server.request(`/api/workspaces/${second.id}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    assert.equal((await server.request(`/api/workspaces/${first.id}`)).status, 200)
    assert.equal((await server.request(`/api/workspaces/${second.id}`)).status, 404)
})

test('keeps legacy workspaceName requests compatible', async (t) => {
    const feed = createFeed({ offers: [{ id: 'item-1' }] })
    const server = await createTestServer(t, {
        fetchImpl: async () => new Response(feed, { status: 200 }),
    })
    await importFeed(server, 'legacy client', feed)
    const comparison = await server.request('/api/workspaces/compare', {
        body: JSON.stringify({ link: 'https://supplier.test/feed.xml', workspaceName: 'legacy client' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    assert.equal(comparison.status, 200)
    assert.deepEqual(comparison.data, {
        comparisonId: 'test-comparison-1',
        baseRevision: 1,
        added: [],
        removed: [],
        updated: [],
    })
})
