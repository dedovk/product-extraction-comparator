import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeed, iMaxiShop } from '../fixtures/feeds.js'
import { createTestServer, importFeed } from '../helpers/testServer.js'

test('imports and normalizes an i-maxi XML file', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'imax test', createFeed({
        ...iMaxiShop,
        offers: [{
            id: 'item-1',
            available: false,
            images: [' image-a ', 'image-a', 'image-b'],
            name: ' Test item ',
            price: '1 299,50',
            vendorCode: '00123',
        }],
    }))
    const item = workspace.groups[0].items[0]

    assert.equal(workspace.id, 'test-workspace-1')
    assert.equal(workspace.schemaVersion, 2)
    assert.equal(item.name, 'Test item')
    assert.equal(item.price, 1299.5)
    assert.deepEqual(item.images, ['image-a', 'image-b'])
    assert.equal(item.vendorCode, '00123')
    assert.equal(item.available, false)
    assert.equal(item.sourceAvailable, false)
    assert.equal(item.manualAvailable, null)
    assert.equal('xml' in item, false)
    assert.deepEqual((await server.listDatabaseFiles()).sort(), [
        'imax-test-test-file-1.json',
        'imax-test-test-file-1.xml',
        'workspaces.index',
    ])
    const storedWorkspace = JSON.parse(await server.readDatabaseFile('imax-test-test-file-1.json'))
    assert.match(storedWorkspace.groups[0].items[0].xml, /<offer id="item-1" available="false">/)
})

test('does not expose vendorCode for another supplier', async (t) => {
    const server = await createTestServer(t)
    const workspace = await importFeed(server, 'other shop', createFeed({
        offers: [{ id: 'item-1', vendorCode: '99999' }],
    }))

    assert.equal('vendorCode' in workspace.groups[0].items[0], false)
})

test('imports a URL through injected fetch without network access', async (t) => {
    const feed = createFeed({ offers: [{ id: 'remote-item' }] })
    const requestedUrls = []
    const server = await createTestServer(t, {
        fetchImpl: async (url) => {
            requestedUrls.push(String(url))
            return new Response(feed, { headers: { 'Content-Type': 'application/xml' }, status: 200 })
        },
    })
    const result = await server.request('/api/groups/import', {
        body: JSON.stringify({ link: 'https://supplier.test/feed.xml', name: 'remote' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
    })

    assert.equal(result.status, 200)
    assert.deepEqual(requestedUrls, ['https://supplier.test/feed.xml'])
    assert.equal(result.data.workspace.groups[0].items[0].id, 'remote-item')
})

test('rejects invalid or empty XML', async (t) => {
    const server = await createTestServer(t)

    for (const xml of ['', '<not-a-feed />']) {
        const result = await server.request('/api/workspaces/import-file?name=invalid', {
            body: xml,
            headers: { 'Content-Type': 'application/xml' },
            method: 'POST',
        })
        assert.equal(result.status, 400)
    }

    assert.deepEqual(await server.listDatabaseFiles(), [])
})

test('normalizes a legacy workspace on read without rewriting its JSON', async (t) => {
    const server = await createTestServer(t)
    const legacyWorkspace = {
        id: 'legacy-id',
        name: 'legacy',
        groups: [{
            id: 'group-1',
            name: 'Legacy group',
            items: [{
                id: 123,
                available: false,
                availabilityTag: 'incorrect',
                images: 'legacy-image',
                name: 'Legacy item',
                price: '25',
                xml: '<offer id="123" available="false"></offer>',
            }],
        }],
    }
    const originalJson = JSON.stringify(legacyWorkspace, null, 2)
    await server.writeDatabaseFile('legacy.json', originalJson)

    const result = await server.request('/api/workspaces/legacy-id')
    const item = result.data.workspace.groups[0].items[0]

    assert.equal(result.status, 200)
    assert.equal(result.data.workspace.schemaVersion, 2)
    assert.equal(item.id, '123')
    assert.equal(item.sourceAvailable, false)
    assert.equal(item.manualAvailable, null)
    assert.equal(item.availabilityTag, 'Нема в наявності')
    assert.deepEqual(item.images, ['legacy-image'])
    assert.equal('xml' in item, false)
    assert.equal(await server.readDatabaseFile('legacy.json'), originalJson)
})
