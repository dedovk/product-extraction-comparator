import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createApp } from '../../server.js'

export async function createTestServer(testContext, options = {}) {
    const ownsDatabaseDirectory = !options.databaseDirectory
    const databaseDirectory = options.databaseDirectory
        || await mkdtemp(path.join(tmpdir(), 'crm-web-test-'))
    let workspaceSequence = 0
    let storageSequence = 0
    let comparisonSequence = 0
    const app = createApp({
        databaseDirectory,
        distDirectory: databaseDirectory,
        fetchImpl: options.fetchImpl,
        logger: options.logger || { error() {}, log() {} },
        now: options.now || (() => new Date('2026-08-30T10:00:00.000Z')),
        createWorkspaceId: () => `test-workspace-${++workspaceSequence}`,
        createStorageSuffix: () => `test-file-${++storageSequence}`,
        createComparisonId: () => `test-comparison-${++comparisonSequence}`,
    })
    const server = await new Promise((resolve) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
    })
    const address = server.address()
    const baseUrl = `http://127.0.0.1:${address.port}`

    testContext.after(async () => {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
        if (ownsDatabaseDirectory) await rm(databaseDirectory, { recursive: true, force: true })
    })

    async function request(route, { body, headers = {}, method = 'GET' } = {}) {
        const response = await fetch(`${baseUrl}${route}`, { body, headers, method })
        const contentType = response.headers.get('content-type') || ''
        const data = contentType.includes('json') ? await response.json() : await response.text()
        return { data, headers: response.headers, response, status: response.status }
    }

    return {
        baseUrl,
        databaseDirectory,
        listDatabaseFiles: () => readdir(databaseDirectory),
        readDatabaseFile: (fileName) => readFile(path.join(databaseDirectory, fileName), 'utf8'),
        writeDatabaseFile: (fileName, content) => writeFile(path.join(databaseDirectory, fileName), content, 'utf8'),
        request,
    }
}

export async function importFeed(testServer, name, xml) {
    const result = await testServer.request(`/api/workspaces/import-file?name=${encodeURIComponent(name)}`, {
        body: xml,
        headers: {
            'Content-Type': 'application/xml',
            'X-File-Name': encodeURIComponent(`${name}.xml`),
        },
        method: 'POST',
    })

    if (result.status !== 200) {
        throw new Error(`Unable to import test feed: ${JSON.stringify(result.data)}`)
    }

    return result.data.workspace
}
