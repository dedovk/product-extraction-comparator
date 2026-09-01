import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

async function compareAndApply(server, workspaceId, available) {
    const feed = createFeed({ offers: [{ id: 'item-1', available }] })
    const comparison = await server.request(`/api/workspaces/compare-file?workspaceId=${workspaceId}`, {
        body: feed,
        headers: { 'Content-Type': 'application/xml' },
        method: 'POST',
    })
    assert.equal(comparison.status, 200)
    assert.equal(comparison.data.updated[0].items.length, 1)

    const merged = await server.request('/api/workspaces/update', {
        body: JSON.stringify({
            comparisonId: comparison.data.comparisonId,
            baseRevision: comparison.data.baseRevision,
            selectedItemIds: {
                added: [],
                removed: [],
                updated: ['item-1'],
            },
            workspaceId,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })
    assert.equal(merged.status, 200)
}

test('rotates change history to the latest seven applied comparisons', async (t) => {
    let minute = 0
    const server = await createTestServer(t, {
        now: () => new Date(`2026-08-30T10:${String(minute++).padStart(2, '0')}:00.000Z`),
    })
    const workspace = await importFeed(server, 'log rotation', createFeed({
        offers: [{ id: 'item-1', available: true }],
    }))

    for (let index = 0; index < 8; index += 1) {
        await compareAndApply(server, workspace.id, index % 2 === 0 ? false : true)
    }

    const logs = await server.request(`/api/workspaces/${workspace.id}/logs`)
    assert.equal(logs.status, 200)
    assert.equal(logs.data.logs.length, 7)
    assert.ok(logs.data.logs.every((entry) => entry.updatedCount === 1))
    assert.ok(new Date(logs.data.logs[0].date) > new Date(logs.data.logs[6].date))
})

test('deleting a workspace removes its JSON, XML and log files', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'delete files', createFeed({
        offers: [{ id: 'item-1', available: true }],
    }))
    await compareAndApply(server, workspace.id, false)
    assert.equal((await server.listDatabaseFiles()).length, 4)

    const deleted = await server.request(`/api/workspaces/${workspace.id}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    assert.deepEqual(deleted.data.deletedFiles, {
        jsonDeleted: true,
        logDeleted: true,
        xmlDeleted: true,
    })
    assert.deepEqual(await server.listDatabaseFiles(), ['workspaces.index'])
})
