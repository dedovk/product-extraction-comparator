import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createFeed } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

async function createSharedDatabase(testContext) {
    const databaseDirectory = await mkdtemp(path.join(tmpdir(), 'crm-web-index-test-'))
    testContext.after(() => rm(databaseDirectory, { recursive: true, force: true }))
    return databaseDirectory
}

async function readWorkspaceIndex(databaseDirectory) {
    return JSON.parse(await readFile(path.join(databaseDirectory, 'workspaces.index'), 'utf8'))
}

test('creates and maintains the persistent workspace index', async (t) => {
    const server = await createTestServer(t)
    const firstWorkspace = await importFeed(server, 'first shop', createFeed({
        offers: [{ id: 'first-item' }],
    }))
    const secondWorkspace = await importFeed(server, 'second shop', createFeed({
        offers: [{ id: 'second-item' }],
    }))

    const initialIndex = await readWorkspaceIndex(server.databaseDirectory)
    assert.equal(initialIndex.schemaVersion, 1)
    assert.deepEqual(initialIndex.workspaces.map(({ id, name }) => ({ id, name })), [
        { id: firstWorkspace.id, name: 'first shop' },
        { id: secondWorkspace.id, name: 'second shop' },
    ])

    const deleted = await server.request(`/api/workspaces/${firstWorkspace.id}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)

    const updatedIndex = await readWorkspaceIndex(server.databaseDirectory)
    assert.deepEqual(updatedIndex.workspaces.map(({ id, name }) => ({ id, name })), [
        { id: secondWorkspace.id, name: 'second shop' },
    ])
})

test('loads the workspace list from the index after a server restart', async (t) => {
    const databaseDirectory = await createSharedDatabase(t)
    const firstServer = await createTestServer(t, { databaseDirectory })
    const workspace = await importFeed(firstServer, 'indexed shop', createFeed({
        offers: [{ id: 'item-1' }],
    }))
    const jsonFile = (await firstServer.listDatabaseFiles()).find((fileName) => fileName.endsWith('.json'))

    // A valid persisted index lets the list endpoint avoid parsing the large workspace JSON.
    await firstServer.writeDatabaseFile(jsonFile, '{ invalid workspace JSON')
    const restartedServer = await createTestServer(t, { databaseDirectory })
    const result = await restartedServer.request('/api/workspaces')

    assert.equal(result.status, 200)
    assert.deepEqual(result.data.workspaces, [{
        id: workspace.id,
        link: '',
        name: 'indexed shop',
    }])
})

test('rebuilds a corrupt workspace index from the stored JSON files', async (t) => {
    const databaseDirectory = await createSharedDatabase(t)
    const firstServer = await createTestServer(t, { databaseDirectory })
    const workspace = await importFeed(firstServer, 'recover shop', createFeed({
        offers: [{ id: 'item-1' }],
    }))

    await writeFile(path.join(databaseDirectory, 'workspaces.index'), '{ corrupt index', 'utf8')
    const restartedServer = await createTestServer(t, { databaseDirectory })
    const result = await restartedServer.request('/api/workspaces')

    assert.equal(result.status, 200)
    assert.equal(result.data.workspaces[0].id, workspace.id)
    const repairedIndex = await readWorkspaceIndex(databaseDirectory)
    assert.equal(repairedIndex.schemaVersion, 1)
    assert.equal(repairedIndex.workspaces[0].id, workspace.id)
})

test('rebuilds a stale index when workspace files are added outside the app', async (t) => {
    const databaseDirectory = await createSharedDatabase(t)
    const firstServer = await createTestServer(t, { databaseDirectory })
    await importFeed(firstServer, 'first shop', createFeed({ offers: [{ id: 'first-item' }] }))
    await writeFile(path.join(databaseDirectory, 'external.json'), JSON.stringify({
        groups: [],
        id: 'external-workspace',
        link: 'file://external.xml',
        name: 'external shop',
    }), 'utf8')

    const restartedServer = await createTestServer(t, { databaseDirectory })
    const result = await restartedServer.request('/api/workspaces')

    assert.equal(result.status, 200)
    assert.deepEqual(result.data.workspaces.map(({ id }) => id), [
        'external-workspace',
        'test-workspace-1',
    ])
    assert.equal((await readWorkspaceIndex(databaseDirectory)).workspaces.length, 2)
})
