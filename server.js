import express from 'express'
import { XMLParser } from 'fast-xml-parser'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    getAvailabilityTag,
    hasManualAvailabilityOverride,
    hasVendorCode,
    normalizeItem,
    normalizeVendorCode,
} from './shared/itemNormalizer.js'

const moduleFilePath = fileURLToPath(import.meta.url)
const defaultDatabaseDirectory = path.join(path.dirname(moduleFilePath), 'DataBase')
const defaultDistDirectory = path.join(path.dirname(moduleFilePath), 'dist')

export function createApp({
    databaseDirectory = defaultDatabaseDirectory,
    distDirectory = defaultDistDirectory,
    fetchImpl = globalThis.fetch,
    logger = console,
    now = () => new Date(),
    createWorkspaceId = () => `import-${Date.now()}`,
    createStorageSuffix = () => Date.now(),
    createComparisonId = () => randomUUID(),
} = {}) {
const app = express()
// Збільшуємо ліміт для великих експортів (100 MB замість стандартних 100 KB)
app.use(express.json({ limit: '100mb' }))
app.use(express.text({ limit: '100mb' }))
const xmlBodyParser = express.text({
    type: ['application/xml', 'text/xml', 'application/octet-stream'],
    limit: '100mb',
})
const maxWorkspaceLogEntries = 7
const comparisonSessionTtlMs = 15 * 60 * 1000
const workspaceMutationQueues = new Map()
const comparisonSessions = new Map()
const workspaceIndexFilePath = path.join(databaseDirectory, 'workspaces.index')
let workspaceCatalog
let workspaceCatalogPromise
let workspaceIndexUpdateQueue = Promise.resolve()
const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    isArray: (name) => ['category', 'offer', 'picture', 'param'].includes(name),
})
const iMaxiShopName = 'інтернет-магазин i-maxi.com.ua'
const iMaxiShopHosts = new Set(['i-maxi.com.ua', 'www.i-maxi.com.ua'])

app.use(express.static(distDirectory))
function asArray(value) {
    return value === undefined ? [] : Array.isArray(value) ? value : [value]
}

function normalizeSupplierValue(value) {
    return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('uk-UA')
}

function isIMaxiShop(shop) {
    if (normalizeSupplierValue(shop?.name) === iMaxiShopName) return true

    try {
        return iMaxiShopHosts.has(new URL(String(shop?.url || '')).hostname.toLocaleLowerCase())
    } catch {
        return false
    }
}

function extractOfferXml(xml) {
    const offers = new Map()
    const offerPattern = /<offer\b[^>]*\bid=["']([^"']+)["'][^>]*>[\s\S]*?<\/offer>/gi
    let match

    while ((match = offerPattern.exec(xml)) !== null) {
        offers.set(String(match[1]), match[0])
    }

    return offers
}

function normalizeGroups(shop, offerXmlById = new Map()) {
    const categories = asArray(shop.categories?.category)
    const offers = asArray(shop.offers?.offer)
    const categoryNames = new Map(categories.map((category) => [String(category['@_id']), category['#text'] || 'Без категории']))
    const groups = new Map()
    const includeVendorCode = isIMaxiShop(shop)

    for (const offer of offers) {
        const categoryId = String(offer.categoryId || 'uncategorized')
        const group = groups.get(categoryId) || {
            id: categoryId,
            name: categoryNames.get(categoryId) || 'Без категории',
            items: [],
        }
        const pictures = asArray(offer.picture)
        const available = offer['@_available'] !== 'false'

        const item = normalizeItem({
            id: String(offer['@_id']),
            xml: offerXmlById.get(String(offer['@_id'])) || '',
            name: offer.name || 'Без названия',
            name_ua: offer.name_ua || '',
            image: pictures[0] || '',
            images: pictures,
            price: offer.price,
            oldPrice: offer.oldprice,
            currency: offer.currencyId || 'UAH',
            url: offer.url || '',
            available,
            vendor: offer.vendor || '',
            ...(includeVendorCode ? { vendorCode: offer.vendorCode } : {}),
        }, { isNew: true, trackVendorCode: includeVendorCode })

        group.items.push(item)
        groups.set(categoryId, group)
    }
    logger.log(`Loaded ${groups.size} groups from the feed`)
    return [...groups.values()]
}

function normalizeStoredGroups(groups) {
    return asArray(groups).map((group) => ({
        ...group,
        id: String(group?.id || ''),
        name: String(group?.name || 'Без категории'),
        items: asArray(group?.items).map((item) => normalizeItem(item)),
    }))
}

function normalizeStoredWorkspace(workspace, workspaceId) {
    const revision = Number(workspace?.revision)

    return {
        ...workspace,
        id: workspaceId,
        schemaVersion: 2,
        revision: Number.isSafeInteger(revision) && revision >= 0 ? revision : 0,
        groups: normalizeStoredGroups(workspace?.groups),
    }
}

function toClientItem(item) {
    const { xml: _xml, ...clientItem } = item
    return clientItem
}

function toClientGroups(groups) {
    return asArray(groups).map((group) => ({
        ...group,
        items: asArray(group?.items).map(toClientItem),
    }))
}

function toClientWorkspace(workspace) {
    return {
        ...workspace,
        groups: toClientGroups(workspace?.groups),
    }
}

function toClientImportResult(result) {
    return {
        ...result,
        workspace: toClientWorkspace(result.workspace),
    }
}

function toClientUpdateResult(result) {
    return {
        ...result,
        workspace: toClientWorkspace(result.workspace),
        changes: {
            added: asArray(result.changes?.added).map(toClientItem),
            updated: asArray(result.changes?.updated).map(toClientItem),
            removed: asArray(result.changes?.removed).map(toClientItem),
        },
    }
}

function createWorkspaceIndexEntry(workspace, fileName) {
    return {
        id: String(workspace?.id || `stored-${fileName.replace(/\.json$/i, '')}`),
        name: String(workspace?.name || fileName.replace(/\.json$/i, '')),
        link: String(workspace?.link || ''),
        fileName,
    }
}

function createWorkspaceCatalog(entries) {
    const byId = new Map()
    const byName = new Map()

    for (const entry of entries) {
        const id = String(entry?.id || '')
        const fileName = String(entry?.fileName || '')
        if (!id || !fileName.endsWith('.json') || path.basename(fileName) !== fileName) {
            throw new Error('Workspace index contains an invalid entry')
        }
        if (byId.has(id)) throw new Error(`Workspace index contains duplicate ID ${id}`)

        const normalizedEntry = {
            id,
            name: String(entry.name || fileName.replace(/\.json$/i, '')),
            link: String(entry.link || ''),
            fileName,
        }
        byId.set(normalizedEntry.id, normalizedEntry)
        if (!byName.has(normalizedEntry.name)) byName.set(normalizedEntry.name, normalizedEntry)
    }

    return { entries: [...byId.values()], byId, byName }
}

async function listWorkspaceJsonFiles() {
    await mkdir(databaseDirectory, { recursive: true })
    return (await readdir(databaseDirectory))
        .filter((fileName) => fileName.endsWith('.json'))
        .sort()
}

async function writeWorkspaceIndex(entries) {
    const temporaryFilePath = `${workspaceIndexFilePath}.tmp-${process.pid}-${Date.now()}`
    const content = JSON.stringify({ schemaVersion: 1, workspaces: entries }, null, 2)

    await mkdir(databaseDirectory, { recursive: true })
    try {
        await writeFile(temporaryFilePath, content, 'utf8')
        await rename(temporaryFilePath, workspaceIndexFilePath)
    } catch (error) {
        await deleteFileIfExists(temporaryFilePath).catch(() => {})
        throw error
    }
}

async function buildWorkspaceCatalog() {
    const entries = []

    for (const fileName of await listWorkspaceJsonFiles()) {
        try {
            const workspace = JSON.parse(await readFile(path.join(databaseDirectory, fileName), 'utf8'))
            entries.push(createWorkspaceIndexEntry(workspace, fileName))
        } catch (error) {
            throw new Error(`Unable to index database file ${fileName}: ${error.message}`)
        }
    }

    const catalog = createWorkspaceCatalog(entries)
    await writeWorkspaceIndex(catalog.entries)
    return catalog
}

async function loadWorkspaceCatalog() {
    try {
        const index = JSON.parse(await readFile(workspaceIndexFilePath, 'utf8'))
        if (index?.schemaVersion !== 1 || !Array.isArray(index.workspaces)) {
            throw new Error('Workspace index has an unsupported format')
        }

        const catalog = createWorkspaceCatalog(index.workspaces)
        const indexedFiles = catalog.entries.map((entry) => entry.fileName).sort()
        const databaseFiles = await listWorkspaceJsonFiles()
        if (indexedFiles.length !== databaseFiles.length
            || indexedFiles.some((fileName, indexPosition) => fileName !== databaseFiles[indexPosition])) {
            throw new Error('Workspace index does not match Database files')
        }

        return catalog
    } catch (error) {
        if (error.code !== 'ENOENT') logger.error('Rebuilding workspace index:', error.message)
        return buildWorkspaceCatalog()
    }
}

async function getWorkspaceCatalog() {
    if (workspaceCatalog) return workspaceCatalog
    if (!workspaceCatalogPromise) {
        workspaceCatalogPromise = loadWorkspaceCatalog()
            .then((catalog) => {
                workspaceCatalog = catalog
                return catalog
            })
            .finally(() => {
                workspaceCatalogPromise = undefined
            })
    }

    return workspaceCatalogPromise
}

function enqueueWorkspaceIndexUpdate(update) {
    const operation = workspaceIndexUpdateQueue.catch(() => {}).then(async () => {
        const currentCatalog = await getWorkspaceCatalog()
        const nextCatalog = createWorkspaceCatalog(update(currentCatalog.entries))
        await writeWorkspaceIndex(nextCatalog.entries)
        workspaceCatalog = nextCatalog
        return nextCatalog
    })
    workspaceIndexUpdateQueue = operation.catch(() => {})
    return operation
}

async function rebuildWorkspaceCatalog() {
    const operation = workspaceIndexUpdateQueue.catch(() => {}).then(async () => {
        const catalog = await buildWorkspaceCatalog()
        workspaceCatalog = catalog
        return catalog
    })
    workspaceIndexUpdateQueue = operation.catch(() => {})
    return operation
}

async function addWorkspaceIndexEntry(workspace, fileName) {
    const entry = createWorkspaceIndexEntry(workspace, fileName)
    await enqueueWorkspaceIndexUpdate((entries) => [
        ...entries.filter((currentEntry) => currentEntry.id !== entry.id && currentEntry.fileName !== fileName),
        entry,
    ])
}

async function removeWorkspaceIndexEntry(workspaceId) {
    await enqueueWorkspaceIndexUpdate(
        (entries) => entries.filter((entry) => entry.id !== workspaceId),
    )
}

async function loadWorkspaces() {
    const catalog = await getWorkspaceCatalog()
    return catalog.entries.map(({ id, name, link }) => ({ id, name, link }))
}

async function readIndexedWorkspace(entry) {
    const filePath = path.join(databaseDirectory, entry.fileName)
    const workspace = JSON.parse(await readFile(filePath, 'utf8'))
    const storedWorkspaceId = workspace.id || `stored-${entry.fileName.replace(/\.json$/i, '')}`

    if (storedWorkspaceId !== entry.id || String(workspace.name || entry.name) !== entry.name) {
        const error = new Error('Workspace index entry is stale')
        error.code = 'STALE_WORKSPACE_INDEX'
        throw error
    }

    return {
        filePath,
        xmlFilePath: filePath.replace(/\.json$/i, '.xml'),
        logFilePath: filePath.replace(/\.json$/i, '.txt'),
        workspace: normalizeStoredWorkspace({
            ...workspace,
            id: storedWorkspaceId,
            name: workspace.name || entry.name,
            link: workspace.link || '',
        }, storedWorkspaceId),
    }
}

async function findIndexedWorkspace(getEntry, retryAfterRebuild = true) {
    const entry = getEntry(await getWorkspaceCatalog())
    if (!entry) return null

    try {
        return await readIndexedWorkspace(entry)
    } catch (error) {
        if (retryAfterRebuild && (error.code === 'ENOENT' || error.code === 'STALE_WORKSPACE_INDEX')) {
            await rebuildWorkspaceCatalog()
            return findIndexedWorkspace(getEntry, false)
        }
        throw error
    }
}

async function loadWorkspace(workspaceId) {
    const storedWorkspace = await findWorkspaceFileById(workspaceId)
    return storedWorkspace?.workspace || null
}

async function findWorkspaceFileById(workspaceId) {
    return findIndexedWorkspace((catalog) => catalog.byId.get(workspaceId))
}

async function resolveWorkspaceId(workspaceId, legacyWorkspaceName = '') {
    const catalog = await getWorkspaceCatalog()

    if (workspaceId) {
        return catalog.byId.has(workspaceId) ? workspaceId : ''
    }

    if (legacyWorkspaceName) {
        return catalog.byName.get(legacyWorkspaceName)?.id || ''
    }

    return ''
}

async function deleteFileIfExists(filePath) {
    try {
        await unlink(filePath)
        return true
    } catch (error) {
        if (error.code === 'ENOENT') return false
        throw error
    }
}

async function deleteWorkspaceFiles(workspaceId) {
    const storedWorkspace = await findWorkspaceFileById(workspaceId)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    const [jsonDeleted, xmlDeleted, logDeleted] = await Promise.all([
        deleteFileIfExists(storedWorkspace.filePath),
        deleteFileIfExists(storedWorkspace.xmlFilePath),
        deleteFileIfExists(storedWorkspace.logFilePath),
    ])
    await removeWorkspaceIndexEntry(workspaceId)

    return { jsonDeleted, xmlDeleted, logDeleted }
}

function createLogItem(item, group) {
    const normalizedItem = normalizeItem(item)
    const logItem = {
        id: normalizedItem.id,
        name: normalizedItem.name,
        name_ua: normalizedItem.name_ua,
        groupId: String(group?.id || ''),
        groupName: String(group?.name || ''),
        available: normalizedItem.available,
        availabilityTag: normalizedItem.availabilityTag,
        price: normalizedItem.price,
        currency: normalizedItem.currency,
    }

    if (hasVendorCode(normalizedItem)) {
        logItem.vendorCode = normalizedItem.vendorCode
    }

    return logItem
}

async function readWorkspaceLogEntries(logFilePath) {
    try {
        const content = await readFile(logFilePath, 'utf8')
        return content
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .flatMap((line) => {
                try {
                    return [JSON.parse(line)]
                } catch {
                    return []
                }
            })
    } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
    }
}

async function getWorkspaceItemDetails(storedWorkspace) {
    const itemDetails = new Map()

    for (const group of asArray(storedWorkspace.workspace.groups)) {
        for (const item of asArray(group.items)) {
            itemDetails.set(String(item.id), item)
        }
    }

    try {
        const xml = await readFile(storedWorkspace.xmlFilePath, 'utf8')
        const document = parser.parse(xml)
        const shop = document.yml_catalog?.shop

        if (shop) {
            for (const group of normalizeGroups(shop, extractOfferXml(xml))) {
                for (const item of group.items) {
                    const itemId = String(item.id)
                    if (!itemDetails.has(itemId)) itemDetails.set(itemId, item)
                }
            }
        }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    const workspaceFiles = (await readdir(databaseDirectory)).filter((fileName) => fileName.endsWith('.json'))

    for (const fileName of workspaceFiles) {
        const filePath = path.join(databaseDirectory, fileName)
        if (filePath === storedWorkspace.filePath) continue

        try {
            const workspace = JSON.parse(await readFile(filePath, 'utf8'))

            for (const group of asArray(workspace.groups)) {
                for (const item of asArray(group.items)) {
                    const itemId = String(item.id)
                    if (!itemDetails.has(itemId)) itemDetails.set(itemId, item)
                }
            }
        } catch (error) {
            logger.error(`Unable to read workspace item details from ${fileName}`, error)
        }
    }

    return itemDetails
}

function enrichLogItems(items, itemDetails) {
    return asArray(items).map((item) => {
        const details = itemDetails.get(String(item.id))

        if (!details) return item

        const enrichedItem = {
            ...item,
            available: typeof item.available === 'boolean' ? item.available : details.available,
            availabilityTag: item.availabilityTag || details.availabilityTag,
            price: typeof item.price === 'number' ? item.price : details.price,
            currency: item.currency || details.currency,
        }

        if (!hasVendorCode(enrichedItem) && hasVendorCode(details)) {
            enrichedItem.vendorCode = normalizeVendorCode(details.vendorCode)
        }

        return enrichedItem
    })
}

async function writeWorkspaceLog(storedWorkspace, timestamp, changes) {
    const added = asArray(changes.added)
    const updated = asArray(changes.updated)
    const removed = asArray(changes.removed)

    if (added.length === 0 && updated.length === 0 && removed.length === 0) return null

    const existingEntries = await readWorkspaceLogEntries(storedWorkspace.logFilePath)

    const logEntry = {
        date: timestamp,
        action: 'compare_applied',
        workspaceId: storedWorkspace.workspace.id,
        workspaceName: storedWorkspace.workspace.name,
        addedCount: added.length,
        updatedCount: updated.length,
        removedCount: removed.length,
        added,
        updated,
        removed,
    }
    const rotatedEntries = [...existingEntries, logEntry].slice(-maxWorkspaceLogEntries)
    const content = `${rotatedEntries.map((entry) => JSON.stringify(entry)).join('\n')}\n`

    await writeFile(storedWorkspace.logFilePath, content, 'utf8')
    return logEntry
}

function updateOfferAvailabilityXml(xml, itemId, isAvailable) {
    const availableValue = isAvailable ? 'true' : 'false'
    const offerPattern = new RegExp(`(<offer\\b[^>]*\\bid=["']${escapeRegExp(String(itemId))}["'][^>]*>)`, 'i')

    if (!offerPattern.test(xml)) {
        throw new Error('Item XML does not contain the matching offer')
    }

    return xml.replace(offerPattern, (openingTag) => {
        if (/\savailable\s*=/i.test(openingTag)) {
            return openingTag.replace(/\savailable\s*=\s*(["'])[^"']*\1/i, ` available="${availableValue}"`)
        }

        return openingTag.replace(/>$/, ` available="${availableValue}">`)
    })
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeXmlText(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function updateOfferVendorCodeXml(xml, vendorCode) {
    const normalizedCode = normalizeVendorCode(vendorCode)
    const vendorCodePattern = /\s*<vendorCode\b[^>]*>[\s\S]*?<\/vendorCode>/i
    const selfClosingVendorCodePattern = /\s*<vendorCode\b[^>]*\/>/i

    if (!normalizedCode) {
        return xml.replace(vendorCodePattern, '').replace(selfClosingVendorCodePattern, '')
    }

    const vendorCodeXml = `<vendorCode>${escapeXmlText(normalizedCode)}</vendorCode>`

    if (vendorCodePattern.test(xml)) {
        return xml.replace(vendorCodePattern, (match) => {
            const leadingWhitespace = match.match(/^\s*/)?.[0] || ''
            return `${leadingWhitespace}${vendorCodeXml}`
        })
    }

    if (selfClosingVendorCodePattern.test(xml)) {
        return xml.replace(selfClosingVendorCodePattern, (match) => {
            const leadingWhitespace = match.match(/^\s*/)?.[0] || ''
            return `${leadingWhitespace}${vendorCodeXml}`
        })
    }

    if (!/<\/offer>/i.test(xml)) {
        throw new Error('Item XML does not contain a closing offer tag')
    }

    return xml.replace(/<\/offer>/i, `  ${vendorCodeXml}\n</offer>`)
}

function enqueueWorkspaceMutation(workspaceId, mutation) {
    const previousMutation = workspaceMutationQueues.get(workspaceId) || Promise.resolve()
    const currentMutation = previousMutation.catch(() => {}).then(mutation)
    const queueTail = currentMutation.catch(() => {})

    workspaceMutationQueues.set(workspaceId, queueTail)
    queueTail.then(() => {
        if (workspaceMutationQueues.get(workspaceId) === queueTail) {
            workspaceMutationQueues.delete(workspaceId)
        }
    })

    return currentMutation
}

async function updateItemAvailability(workspaceId, itemId, isAvailable) {
    const storedWorkspace = await findWorkspaceFileById(workspaceId)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    const groups = asArray(storedWorkspace.workspace.groups).map((group) => ({
        ...group,
        items: asArray(group.items),
    }))
    let updatedItem = null

    for (const group of groups) {
        const itemIndex = group.items.findIndex((groupItem) => String(groupItem.id) === itemId)
        const item = group.items[itemIndex]

        if (!item) continue

        if (typeof item.xml !== 'string' || !item.xml.trim()) {
            throw new Error('Item XML is missing. Re-import the workspace before changing availability.')
        }

        updatedItem = normalizeItem({
            ...item,
            manualAvailable: isAvailable,
        }, { isNew: item.isNew === true })
        updatedItem.xml = updateOfferAvailabilityXml(updatedItem.xml, itemId, updatedItem.available)
        group.items[itemIndex] = updatedItem
        break
    }

    if (!updatedItem) {
        throw new Error('Item not found in workspace')
    }

    const updatedWorkspace = {
        ...storedWorkspace.workspace,
        groups,
        revision: storedWorkspace.workspace.revision + 1,
        updatedAt: now().toISOString(),
    }

    await writeFile(storedWorkspace.filePath, JSON.stringify(updatedWorkspace, null, 2), 'utf8')

    return {
        item: {
            id: String(updatedItem.id),
            available: updatedItem.available,
            availabilityTag: updatedItem.availabilityTag,
            sourceAvailable: updatedItem.sourceAvailable,
            manualAvailable: updatedItem.manualAvailable,
        },
        revision: updatedWorkspace.revision,
        updatedAt: updatedWorkspace.updatedAt,
    }
}

class WorkspaceMutationConflictError extends Error {
    constructor(message, code, currentRevision) {
        super(message)
        this.code = code
        this.currentRevision = currentRevision
        this.status = 409
    }
}

function deleteComparisonSessionsForWorkspace(workspaceId) {
    for (const [comparisonId, session] of comparisonSessions) {
        if (session.workspaceId === workspaceId) comparisonSessions.delete(comparisonId)
    }
}

function cleanupExpiredComparisonSessions() {
    const currentTime = now().getTime()

    for (const [comparisonId, session] of comparisonSessions) {
        if (session.expiresAt <= currentTime) comparisonSessions.delete(comparisonId)
    }
}

function createComparisonSession(workspaceId, changes) {
    cleanupExpiredComparisonSessions()
    deleteComparisonSessionsForWorkspace(workspaceId)

    const comparisonId = String(createComparisonId())
    const session = {
        comparisonId,
        workspaceId,
        baseRevision: changes.baseRevision,
        changes,
        expiresAt: now().getTime() + comparisonSessionTtlMs,
    }
    comparisonSessions.set(comparisonId, session)

    return {
        comparisonId,
        baseRevision: changes.baseRevision,
        added: toClientGroups(changes.added),
        removed: toClientGroups(changes.removed),
        updated: toClientGroups(changes.updated),
    }
}

function getComparisonSession(comparisonId, workspaceId, baseRevision) {
    cleanupExpiredComparisonSessions()
    const session = comparisonSessions.get(comparisonId)

    if (!session || session.workspaceId !== workspaceId || session.baseRevision !== baseRevision) {
        throw new WorkspaceMutationConflictError(
            'Результат порівняння застарів або був втрачений. Виконайте порівняння повторно.',
            'COMPARISON_EXPIRED',
            undefined,
        )
    }

    return session
}

function selectComparisonGroups(groups, requestedItemIds, operationName) {
    const selectedIds = new Set()

    for (const rawItemId of requestedItemIds) {
        const itemId = String(rawItemId || '').trim()
        if (!itemId) throw new Error(`${operationName} contains an empty item ID`)
        if (selectedIds.has(itemId)) throw new Error(`${operationName} contains duplicate item ID ${itemId}`)
        selectedIds.add(itemId)
    }

    const foundIds = new Set()
    const selectedGroups = asArray(groups)
        .map((group) => ({
            ...group,
            items: asArray(group.items).filter((item) => {
                const itemId = String(item?.id || '')
                if (!selectedIds.has(itemId)) return false
                if (foundIds.has(itemId)) throw new Error(`${operationName} contains duplicate item ID ${itemId}`)
                foundIds.add(itemId)
                return true
            }),
        }))
        .filter((group) => group.items.length > 0)

    for (const itemId of selectedIds) {
        if (!foundIds.has(itemId)) throw new Error(`${operationName} contains unknown item ID ${itemId}`)
    }

    return selectedGroups
}

function resolveComparisonSelection(session, selectedItemIds) {
    return {
        itemsToAdd: selectComparisonGroups(session.changes.added, selectedItemIds.added, 'selectedItemIds.added'),
        itemsToRemove: selectComparisonGroups(session.changes.removed, selectedItemIds.removed, 'selectedItemIds.removed'),
        itemsToUpdate: selectComparisonGroups(session.changes.updated, selectedItemIds.updated, 'selectedItemIds.updated'),
    }
}

function buildWorkspaceMutationIndex(groups) {
    const groupById = new Map()
    const itemById = new Map()

    for (const group of groups) {
        const groupId = String(group?.id || '').trim()
        if (!groupId) throw new Error('Workspace contains a group without an ID')
        if (groupById.has(groupId)) throw new Error(`Workspace contains duplicate group ID ${groupId}`)
        groupById.set(groupId, group)

        for (let itemIndex = 0; itemIndex < group.items.length; itemIndex += 1) {
            const item = group.items[itemIndex]
            const itemId = String(item?.id || '').trim()
            if (!itemId) throw new Error(`Group ${groupId} contains an item without an ID`)
            if (itemById.has(itemId)) throw new Error(`Workspace contains duplicate item ID ${itemId}`)
            itemById.set(itemId, { group, item, itemIndex })
        }
    }

    return { groupById, itemById }
}

function addUniqueOperationId(targetSet, itemId, operationName) {
    if (!itemId) throw new Error(`${operationName} contains an item without an ID`)
    if (targetSet.has(itemId)) throw new Error(`${operationName} contains duplicate item ID ${itemId}`)
    targetSet.add(itemId)
}

async function updateWorkspaceGroups(workspaceId, baseRevision, itemsToAdd, itemsToRemove, itemsToUpdate) {
    const storedWorkspace = await findWorkspaceFileById(workspaceId)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    if (storedWorkspace.workspace.revision !== baseRevision) {
        throw new WorkspaceMutationConflictError(
            'Робочий простір змінився після порівняння. Виконайте порівняння повторно.',
            'WORKSPACE_CHANGED',
            storedWorkspace.workspace.revision,
        )
    }

    let groups = asArray(storedWorkspace.workspace.groups).map((group) => ({
        ...group,
        items: asArray(group.items).map((item) => normalizeItem(item, { isNew: false })),
    }))
    const changes = { added: [], removed: [], updated: [] }

    const initialIndex = buildWorkspaceMutationIndex(groups)
    const itemIdsToRemove = new Set()
    const itemIdsToUpdate = new Set()
    const itemIdsToAdd = new Set()
    const normalizedUpdates = []
    const normalizedAdditions = []

    for (const group of asArray(itemsToRemove)) {
        for (const item of asArray(group?.items)) {
            addUniqueOperationId(itemIdsToRemove, String(item?.id || '').trim(), 'itemsToRemove')
        }
    }

    for (const incomingGroup of asArray(itemsToUpdate)) {
        for (const rawIncomingItem of asArray(incomingGroup?.items)) {
            if (typeof rawIncomingItem?.available !== 'boolean' && typeof rawIncomingItem?.sourceAvailable !== 'boolean') {
                throw new Error(`Item ${rawIncomingItem?.id || ''} does not contain a valid availability value`)
            }

            const incomingItem = normalizeItem(rawIncomingItem, { isNew: false })
            const matchedItemId = String(rawIncomingItem?.matchedItemId || incomingItem.id || '').trim()
            addUniqueOperationId(itemIdsToUpdate, matchedItemId, 'itemsToUpdate')

            if (typeof incomingItem.xml !== 'string' || !incomingItem.xml.trim()) {
                throw new Error(`Item ${incomingItem.id} does not contain XML data`)
            }

            normalizedUpdates.push({ incomingItem, matchedItemId })
        }
    }

    for (const incomingGroup of asArray(itemsToAdd)) {
        const groupId = String(incomingGroup?.id || '').trim()
        if (!groupId) throw new Error('itemsToAdd contains a group without an ID')

        const incomingItems = []
        for (const rawIncomingItem of asArray(incomingGroup?.items)) {
            const itemId = String(rawIncomingItem?.id || '').trim()
            addUniqueOperationId(itemIdsToAdd, itemId, 'itemsToAdd')
            incomingItems.push(normalizeItem({
                ...rawIncomingItem,
                manualAvailable: null,
            }, { isNew: true }))
        }

        if (incomingItems.length > 0) {
            normalizedAdditions.push({
                groupId,
                groupName: String(incomingGroup?.name || 'Без категории'),
                incomingGroup,
                incomingItems,
            })
        }
    }

    for (const itemId of itemIdsToRemove) {
        if (itemIdsToUpdate.has(itemId) || itemIdsToAdd.has(itemId)) {
            throw new Error(`Item ${itemId} is present in multiple merge operations`)
        }
        if (!initialIndex.itemById.has(itemId)) {
            throw new WorkspaceMutationConflictError(
                `Item ${itemId} selected for removal no longer exists`,
                'WORKSPACE_ITEM_CHANGED',
                storedWorkspace.workspace.revision,
            )
        }
    }

    for (const itemId of itemIdsToUpdate) {
        if (itemIdsToAdd.has(itemId) || itemIdsToRemove.has(itemId)) {
            throw new Error(`Item ${itemId} is present in multiple merge operations`)
        }
        if (!initialIndex.itemById.has(itemId)) {
            throw new WorkspaceMutationConflictError(
                `Item ${itemId} selected for update no longer exists`,
                'WORKSPACE_ITEM_CHANGED',
                storedWorkspace.workspace.revision,
            )
        }
    }

    for (const itemId of itemIdsToAdd) {
        if (initialIndex.itemById.has(itemId)) {
            throw new WorkspaceMutationConflictError(
                `Item ${itemId} selected for addition already exists`,
                'WORKSPACE_ITEM_CHANGED',
                storedWorkspace.workspace.revision,
            )
        }
    }

    if (itemIdsToRemove.size > 0) {
        groups = groups
            .map((group) => {
                const remainingItems = []

                for (const item of group.items) {
                    if (itemIdsToRemove.has(String(item.id))) {
                        changes.removed.push(createLogItem(item, group))
                    } else {
                        remainingItems.push(item)
                    }
                }

                return { ...group, items: remainingItems }
            })
            .filter((group) => group.items.length > 0)
    }

    const mutationIndex = buildWorkspaceMutationIndex(groups)

    for (const { incomingItem, matchedItemId } of normalizedUpdates) {
        const match = mutationIndex.itemById.get(matchedItemId)
        if (!match) {
            throw new WorkspaceMutationConflictError(
                `Item ${matchedItemId} selected for update no longer exists`,
                'WORKSPACE_ITEM_CHANGED',
                storedWorkspace.workspace.revision,
            )
        }
        const { group: matchedGroup, item: matchedItem, itemIndex: matchedItemIndex } = match

        const previousAvailable = matchedItem.sourceAvailable
        const previousEffectiveAvailable = matchedItem.available
        const hadManualAvailabilityOverride = hasManualAvailabilityOverride(matchedItem)
        const incomingSourceAvailable = incomingItem.sourceAvailable
        const availabilityChanged = previousAvailable !== incomingSourceAvailable
        const incomingHasVendorCode = hasVendorCode(incomingItem)
        const previousVendorCode = hasVendorCode(matchedItem)
            ? normalizeVendorCode(matchedItem.vendorCode)
            : ''
        const mergedItemData = {
            ...matchedItem,
            sourceAvailable: availabilityChanged ? incomingSourceAvailable : previousAvailable,
            manualAvailable: availabilityChanged ? null : matchedItem.manualAvailable,
            ...(incomingHasVendorCode
                ? { vendorCode: incomingItem.vendorCode }
                : {}),
        }
        let normalizedMatchedItem = normalizeItem(mergedItemData, { isNew: false })
        let updatedItemXml = String(matchedItem.id) === String(incomingItem.id)
            ? incomingItem.xml
            : matchedItem.xml
        updatedItemXml = updateOfferAvailabilityXml(updatedItemXml, matchedItem.id, normalizedMatchedItem.available)

        if (incomingHasVendorCode && String(matchedItem.id) !== String(incomingItem.id)) {
            updatedItemXml = updateOfferVendorCodeXml(updatedItemXml, normalizedMatchedItem.vendorCode)
        }

        normalizedMatchedItem = normalizeItem({
            ...normalizedMatchedItem,
            xml: updatedItemXml,
        }, { isNew: false })
        matchedGroup.items[matchedItemIndex] = normalizedMatchedItem
        const updatedLogItem = {
            ...createLogItem(normalizedMatchedItem, matchedGroup),
            previousAvailable,
            previousAvailabilityTag: typeof previousAvailable === 'boolean'
                ? getAvailabilityTag(previousAvailable)
                : '',
            previousEffectiveAvailable,
            hadManualAvailabilityOverride,
        }

        if (incomingHasVendorCode) {
            updatedLogItem.previousVendorCode = previousVendorCode
        }

        changes.updated.push(updatedLogItem)
    }

    for (const { groupId, groupName, incomingGroup, incomingItems } of normalizedAdditions) {
        let existingGroup = mutationIndex.groupById.get(groupId)
        if (!existingGroup) {
            existingGroup = {
                ...incomingGroup,
                id: groupId,
                name: groupName,
                items: incomingItems,
            }
            groups.push(existingGroup)
            mutationIndex.groupById.set(groupId, existingGroup)
            incomingItems.forEach((item, itemIndex) => {
                mutationIndex.itemById.set(String(item.id), { group: existingGroup, item, itemIndex })
            })
            changes.added.push(...incomingItems.map((item) => createLogItem(item, incomingGroup)))
            continue
        }

        for (const item of incomingItems) {
            const itemIndex = existingGroup.items.length
            existingGroup.items.push(item)
            mutationIndex.itemById.set(String(item.id), { group: existingGroup, item, itemIndex })
            changes.added.push(createLogItem(item, existingGroup))
        }
    }

    const timestamp = now().toISOString()
    const updatedWorkspace = {
        ...storedWorkspace.workspace,
        groups,
        revision: storedWorkspace.workspace.revision + 1,
        updatedAt: timestamp,
    }

    await writeFile(storedWorkspace.filePath, JSON.stringify(updatedWorkspace, null, 2), 'utf8')

    try {
        const logEntry = await writeWorkspaceLog(storedWorkspace, timestamp, changes)
        return { workspace: updatedWorkspace, changes, logEntry }
    } catch (error) {
        try {
            await writeFile(storedWorkspace.filePath, JSON.stringify(storedWorkspace.workspace, null, 2), 'utf8')
        } catch (rollbackError) {
            logger.error('Unable to roll back workspace after log write failure', rollbackError)
        }
        throw error
    }
}

function parseFeedXml(xml) {
    if (typeof xml !== 'string' || !xml.trim()) {
        throw new Error('XML feed is empty')
    }

    let document

    try {
        document = parser.parse(xml)
    } catch {
        throw new Error('The file does not contain valid XML')
    }

    const shop = document.yml_catalog?.shop

    if (!shop) {
        throw new Error('The XML does not contain a valid product feed')
    }

    return {
        xml,
        shop,
        groups: normalizeGroups(shop, extractOfferXml(xml)),
    }
}

async function loadFeed(link) {
    let sourceUrl

    try {
        sourceUrl = new URL(link)
    } catch {
        throw new Error('Link must be a valid URL')
    }

    if (!['http:', 'https:'].includes(sourceUrl.protocol)) {
        throw new Error('Link must use HTTP or HTTPS')
    }

    const response = await fetchImpl(sourceUrl)
    if (!response.ok) {
        throw new Error(`Feed request failed with status ${response.status}`)
    }

    return parseFeedXml(await response.text())
}

async function loadFeedGroups(link) {
    return (await loadFeed(link)).groups
}

function normalizeItemName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function getItemNames(item) {
    return [normalizeItemName(item?.name), normalizeItemName(item?.name_ua)].filter(Boolean)
}

function getWorkspaceItemIdentity(workspace) {
    const items = asArray(workspace.groups).flatMap((group) => asArray(group.items))

    return {
        ids: new Set(items.map((item) => String(item?.id || '').trim()).filter(Boolean)),
        names: new Set(items.flatMap(getItemNames)),
    }
}

function indexWorkspaceItems(workspace) {
    const byId = new Map()
    const byName = new Map()

    for (const group of asArray(workspace?.groups)) {
        for (const item of asArray(group?.items)) {
            const entry = { group, item }
            const id = String(item?.id || '').trim()
            if (id && !byId.has(id)) byId.set(id, entry)

            for (const name of getItemNames(item)) {
                if (!byName.has(name)) byName.set(name, entry)
            }
        }
    }

    return { byId, byName }
}

function findMatchingWorkspaceItem(item, itemIndex) {
    const id = String(item?.id || '').trim()
    if (id && itemIndex.byId.has(id)) return itemIndex.byId.get(id)

    for (const name of getItemNames(item)) {
        if (itemIndex.byName.has(name)) return itemIndex.byName.get(name)
    }

    return null
}

function findItemUpdates(feedGroups, workspace) {
    const existingItemIndex = indexWorkspaceItems(workspace)

    return asArray(feedGroups)
        .map((group) => ({
            ...group,
            items: asArray(group.items).flatMap((item) => {
                const normalizedIncomingItem = normalizeItem(item, { isNew: false })
                const match = findMatchingWorkspaceItem(normalizedIncomingItem, existingItemIndex)
                if (!match) return []
                const normalizedStoredItem = normalizeItem(match.item)

                const previousAvailable = normalizedStoredItem.sourceAvailable
                const incomingAvailable = normalizedIncomingItem.sourceAvailable
                const availabilityChanged = previousAvailable !== incomingAvailable
                const vendorCodeChanged = hasVendorCode(normalizedIncomingItem)
                    && normalizeVendorCode(normalizedStoredItem.vendorCode) !== normalizedIncomingItem.vendorCode

                if (!availabilityChanged && !vendorCodeChanged) return []

                return [{
                    ...normalizedIncomingItem,
                    isNew: false,
                    matchedItemId: normalizedStoredItem.id,
                    previousAvailable,
                    previousAvailabilityTag: getAvailabilityTag(previousAvailable),
                    previousEffectiveAvailable: normalizedStoredItem.available,
                    hadManualAvailabilityOverride: hasManualAvailabilityOverride(normalizedStoredItem),
                    ...(vendorCodeChanged
                        ? { previousVendorCode: normalizeVendorCode(normalizedStoredItem.vendorCode) }
                        : {}),
                }]
            }),
        }))
        .filter((group) => group.items.length > 0)
}

function filterGroupsByMissingItems(groups, identityToCompare) {
    return asArray(groups)
        .map((group) => ({
            ...group,
            items: asArray(group.items).filter((item) => {
                const id = String(item?.id || '').trim()
                const names = getItemNames(item)
                const idMatches = Boolean(id) && identityToCompare.ids.has(id)
                const nameMatches = names.some((name) => identityToCompare.names.has(name))

                return !idMatches && !nameMatches
            }),
        }))
        .filter((group) => group.items.length > 0)
}

function markGroupsAsNew(groups) {
    return asArray(groups).map((group) => ({
        ...group,
        items: asArray(group.items).map((item) => normalizeItem(item, { isNew: true })),
    }))
}

function getExportItemIds(body) {
    return Array.isArray(body?.itemIds)
        ? body.itemIds.map(String).filter(Boolean)
        : []
}

function replaceOffersInXml(xml, selectedItems) {
    const offerXml = selectedItems.map((item) => item.xml).filter(Boolean)

    if (offerXml.length !== selectedItems.length) {
        throw new Error('Some selected items do not have original XML data. Re-import this workspace.')
    }

    const offersBlock = /<offers\b[^>]*>[\s\S]*?<\/offers>/i
    if (!offersBlock.test(xml)) {
        throw new Error('Initial workspace XML does not contain an offers section')
    }

    return xml.replace(offersBlock, (match) => {
        const openingTag = match.match(/^<offers\b[^>]*>/i)[0]
        const closingTag = '</offers>'
        return `${openingTag}\n${offerXml.join('\n')}\n${closingTag}`
    })
}

async function compareWorkspaceGroups(feedGroups, workspaceId) {
    const storedWorkspace = await findWorkspaceFileById(workspaceId)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }
    const { workspace } = storedWorkspace

    const existingItemIdentity = getWorkspaceItemIdentity(workspace)
    const feedItemIdentity = getWorkspaceItemIdentity({ groups: feedGroups })

    return {
        baseRevision: workspace.revision,
        added: markGroupsAsNew(filterGroupsByMissingItems(feedGroups, existingItemIdentity)),
        removed: filterGroupsByMissingItems(workspace.groups, feedItemIdentity),
        updated: findItemUpdates(feedGroups, workspace),
    }
}

async function compareWorkspaceItems(link, workspaceId) {
    return compareWorkspaceGroups(await loadFeedGroups(link), workspaceId)
}

async function saveImportedWorkspace(name, feed, source = {}) {
    const { groups: sourceGroups, shop, xml } = feed
    const workspaceName = name || shop.name || shop.company || 'Imported workspace'
    const workspace = {
        id: createWorkspaceId(),
        schemaVersion: 2,
        revision: 1,
        name: workspaceName,
        link: source.link || '',
        sourceFileName: source.fileName || '',
        groups: sourceGroups,
    }
    const fileName = `${slugify(workspaceName)}-${createStorageSuffix()}.json`
    const filePath = path.join(databaseDirectory, fileName)
    const xmlFilePath = filePath.replace(/\.json$/i, '.xml')

    await getWorkspaceCatalog()
    await mkdir(databaseDirectory, { recursive: true })
    try {
        await writeFile(filePath, JSON.stringify({ ...workspace, importedAt: now().toISOString() }, null, 2), 'utf8')
        await writeFile(xmlFilePath, xml, 'utf8')
        await addWorkspaceIndexEntry(workspace, fileName)
    } catch (error) {
        await Promise.all([
            deleteFileIfExists(filePath),
            deleteFileIfExists(xmlFilePath),
        ])
        throw error
    }

    return { workspace, fileName, xmlFileName: path.basename(xmlFilePath) }
}

async function importGroups(name, link) {
    return saveImportedWorkspace(name, await loadFeed(link), { link })
}

async function importGroupsFromXml(name, xml, fileName) {
    return saveImportedWorkspace(name, parseFeedXml(xml), { fileName })
}

function slugify(value) {
    return value
        .toLowerCase()
        .replace(/[^a-zа-яіїєґ0-9]+/gi, '-')
        .replace(/^-|-$/g, '') || 'group'
}

function getUploadedFileName(request) {
    const encodedFileName = typeof request.headers['x-file-name'] === 'string'
        ? request.headers['x-file-name']
        : ''

    if (!encodedFileName) return 'feed.xml'

    try {
        return decodeURIComponent(encodedFileName)
    } catch {
        return encodedFileName
    }
}

app.get('/api/workspaces', async (_request, response) => {
    try {
        response.json({ workspaces: await loadWorkspaces() })
    } catch (error) {
        logger.error(error)
        response.status(500).json({ error: 'Unable to load workspaces' })
    }
})

app.get('/api/workspaces/:workspaceId', async (request, response) => {
    try {
        const workspace = await loadWorkspace(request.params.workspaceId)

        if (!workspace) {
            return response.status(404).json({ error: 'Workspace not found' })
        }

        return response.json({ workspace: toClientWorkspace(workspace) })
    } catch (error) {
        logger.error(error)
        return response.status(500).json({ error: 'Unable to load workspace' })
    }
})

app.get('/api/workspaces/:workspaceId/logs', async (request, response) => {
    try {
        const storedWorkspace = await findWorkspaceFileById(request.params.workspaceId)

        if (!storedWorkspace) {
            return response.status(404).json({ error: 'Workspace not found' })
        }

        const logs = await readWorkspaceLogEntries(storedWorkspace.logFilePath)
        const itemDetails = await getWorkspaceItemDetails(storedWorkspace)
        const enrichedLogs = logs.map((log) => ({
            ...log,
            added: enrichLogItems(log.added, itemDetails),
            updated: enrichLogItems(log.updated, itemDetails),
            removed: enrichLogItems(log.removed, itemDetails),
        }))
        return response.status(200).json({ logs: enrichedLogs.reverse() })
    } catch (error) {
        logger.error(error)
        return response.status(500).json({ error: 'Unable to load workspace logs' })
    }
})

app.delete('/api/workspaces/:workspaceId', async (request, response) => {
    const workspaceId = String(request.params.workspaceId || '').trim()

    if (!workspaceId) {
        return response.status(400).json({ error: 'workspaceId is required' })
    }

    try {
        const deletedFiles = await deleteWorkspaceFiles(workspaceId)
        deleteComparisonSessionsForWorkspace(workspaceId)
        return response.status(200).json({ success: true, workspaceId, deletedFiles })
    } catch (error) {
        logger.error(error)
        const status = error.message === 'Workspace not found' ? 404 : 500
        return response.status(status).json({ error: error.message || 'Unable to delete workspace' })
    }
})

app.post('/api/groups/import', async (request, response) => {
    const name = typeof request.body?.name === 'string' ? request.body.name.trim() : ''
    const link = typeof request.body?.link === 'string' ? request.body.link.trim() : ''

    if (!name || !link) {
        return response.status(400).json({ error: 'Name and link are required' })
    }

    try {
        const result = await importGroups(name, link)
        return response.status(200).json(toClientImportResult(result))
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to import the product feed' })
    }
})

app.post('/api/workspaces/import', async (request, response) => {
    const link = typeof request.body?.link === 'string' ? request.body.link.trim() : ''

    if (!link) {
        return response.status(400).json({ error: 'Link is required' })
    }

    try {
        const result = await importGroups('', link)
        return response.status(200).json(toClientImportResult(result))
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to import the workspace' })
    }
})

app.post('/api/workspaces/import-file', xmlBodyParser, async (request, response) => {
    const name = typeof request.query?.name === 'string' ? request.query.name.trim() : ''

    try {
        const result = await importGroupsFromXml(name, request.body, getUploadedFileName(request))
        return response.status(200).json(toClientImportResult(result))
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to import the XML file' })
    }
})

app.post('/api/workspaces/compare', async (request, response) => {
    const link = typeof request.body?.link === 'string' ? request.body.link.trim() : ''
    const requestedWorkspaceId = typeof request.body?.workspaceId === 'string' ? request.body.workspaceId.trim() : ''
    const legacyWorkspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''

    if (!link || (!requestedWorkspaceId && !legacyWorkspaceName)) {
        return response.status(400).json({ error: 'Link and workspaceId are required' })
    }

    try {
        const workspaceId = await resolveWorkspaceId(requestedWorkspaceId, legacyWorkspaceName)
        if (!workspaceId) throw new Error('Workspace not found')
        const changes = await compareWorkspaceItems(link, workspaceId)
        return response.status(200).json(createComparisonSession(workspaceId, changes))
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to compare workspace items' })
    }
})

app.post('/api/workspaces/compare-file', xmlBodyParser, async (request, response) => {
    const requestedWorkspaceId = typeof request.query?.workspaceId === 'string'
        ? request.query.workspaceId.trim()
        : ''
    const legacyWorkspaceName = typeof request.query?.workspaceName === 'string'
        ? request.query.workspaceName.trim()
        : ''

    if (!requestedWorkspaceId && !legacyWorkspaceName) {
        return response.status(400).json({ error: 'workspaceId is required' })
    }

    try {
        const workspaceId = await resolveWorkspaceId(requestedWorkspaceId, legacyWorkspaceName)
        if (!workspaceId) throw new Error('Workspace not found')
        const feedGroups = parseFeedXml(request.body).groups
        const changes = await compareWorkspaceGroups(feedGroups, workspaceId)
        return response.status(200).json(createComparisonSession(workspaceId, changes))
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to compare the XML file' })
    }
})

app.post('/api/workspaces/update', async (request, response) => {
    const requestedWorkspaceId = typeof request.body?.workspaceId === 'string' ? request.body.workspaceId.trim() : ''
    const legacyWorkspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''
    const comparisonId = typeof request.body?.comparisonId === 'string' ? request.body.comparisonId.trim() : ''
    const selectedItemIds = request.body?.selectedItemIds
    const baseRevision = request.body?.baseRevision

    if ((!requestedWorkspaceId && !legacyWorkspaceName)
        || !comparisonId
        || !Number.isSafeInteger(baseRevision)
        || baseRevision < 0
        || !selectedItemIds
        || !Array.isArray(selectedItemIds.added)
        || !Array.isArray(selectedItemIds.removed)
        || !Array.isArray(selectedItemIds.updated)
        || selectedItemIds.added.length + selectedItemIds.removed.length + selectedItemIds.updated.length === 0) {
        return response.status(400).json({ error: 'workspaceId, comparisonId, non-negative integer baseRevision and selectedItemIds arrays are required' })
    }

    try {
        const workspaceId = await resolveWorkspaceId(requestedWorkspaceId, legacyWorkspaceName)
        if (!workspaceId) throw new Error('Workspace not found')
        const comparisonSession = getComparisonSession(comparisonId, workspaceId, baseRevision)
        const { itemsToAdd, itemsToRemove, itemsToUpdate } = resolveComparisonSelection(comparisonSession, selectedItemIds)
        const result = await enqueueWorkspaceMutation(
            workspaceId,
            () => updateWorkspaceGroups(workspaceId, baseRevision, itemsToAdd, itemsToRemove, itemsToUpdate),
        )
        comparisonSessions.delete(comparisonId)
        return response.status(200).json(toClientUpdateResult(result))
    } catch (error) {
        logger.error(error)
        return response.status(error.status || 400).json({
            error: error.message || 'Unable to update workspace',
            ...(error.code ? { code: error.code } : {}),
            ...(Number.isSafeInteger(error.currentRevision) ? { currentRevision: error.currentRevision } : {}),
        })
    }
})

app.post('/api/items/availability', async (request, response) => {
    const itemId = typeof request.body?.id === 'string' || typeof request.body?.id === 'number'
        ? String(request.body.id).trim()
        : ''
    const requestedWorkspaceId = typeof request.body?.workspaceId === 'string' ? request.body.workspaceId.trim() : ''
    const legacyWorkspaceName = typeof request.body?.workspace === 'string' ? request.body.workspace.trim() : ''
    const isAvailable = request.body?.isAvailable

    if (!itemId || (!requestedWorkspaceId && !legacyWorkspaceName) || typeof isAvailable !== 'boolean') {
        return response.status(400).json({ error: 'id, workspaceId, and boolean isAvailable are required' })
    }

    try {
        const workspaceId = await resolveWorkspaceId(requestedWorkspaceId, legacyWorkspaceName)
        if (!workspaceId) throw new Error('Workspace not found')
        const result = await enqueueWorkspaceMutation(
            workspaceId,
            () => updateItemAvailability(workspaceId, itemId, isAvailable),
        )
        return response.status(200).json(result)
    } catch (error) {
        logger.error(error)
        return response.status(400).json({ error: error.message || 'Unable to update item availability' })
    }
})

app.post('/api/workspaces/export', async (request, response) => {
    const requestedWorkspaceId = typeof request.body?.workspaceId === 'string' ? request.body.workspaceId.trim() : ''
    const legacyWorkspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''
    const comparisonId = typeof request.body?.comparisonId === 'string' ? request.body.comparisonId.trim() : ''
    const itemIds = getExportItemIds(request.body)

    if ((!requestedWorkspaceId && !legacyWorkspaceName) || itemIds.length === 0) {
        return response.status(400).json({ error: 'workspaceId and selected itemIds or groups are required' })
    }

    try {
        const workspaceId = await resolveWorkspaceId(requestedWorkspaceId, legacyWorkspaceName)
        const storedWorkspace = workspaceId ? await findWorkspaceFileById(workspaceId) : null
        if (!storedWorkspace) {
            return response.status(400).json({ error: 'Workspace not found' })
        }

        const initialXml = await readFile(storedWorkspace.xmlFilePath, 'utf8')
        const selectedItemIds = new Set(itemIds.map(String))
        const comparisonItemXmlById = new Map()

        if (comparisonId) {
            const comparisonSession = getComparisonSession(
                comparisonId,
                workspaceId,
                storedWorkspace.workspace.revision,
            )
            for (const group of [...comparisonSession.changes.added, ...comparisonSession.changes.updated]) {
                for (const item of asArray(group.items)) {
                    if (item.id && item.xml) comparisonItemXmlById.set(String(item.id), item.xml)
                }
            }
        }

        const initialItemXmlById = extractOfferXml(initialXml)
        const storedItemXmlById = new Map(
            storedWorkspace.workspace.groups.flatMap((group) => group.items)
                .filter((item) => item.id && item.xml)
                .map((item) => [item.id, item.xml]),
        )
        const selectedItems = [...selectedItemIds].flatMap((itemId) => {
            const itemXml = storedItemXmlById.get(itemId)
                || comparisonItemXmlById.get(itemId)
                || initialItemXmlById.get(itemId)
            return itemXml ? [{ id: itemId, xml: itemXml }] : []
        })

        if (selectedItems.length === 0) {
            return response.status(400).json({ error: 'No matching items found in workspace' })
        }

        const xml = replaceOffersInXml(initialXml, selectedItems)
        const fileName = `${slugify(storedWorkspace.workspace.name || workspaceId)}-selected.xml`

        response.setHeader('Content-Type', 'application/xml; charset=utf-8')
        response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        response.setHeader('Content-Length', Buffer.byteLength(xml, 'utf8'))
        return response.status(200).send(xml)
    } catch (error) {
        logger.error(error)
        return response.status(error.status || 400).json({
            error: error.message || 'Unable to export workspace items',
            ...(error.code ? { code: error.code } : {}),
            ...(Number.isSafeInteger(error.currentRevision) ? { currentRevision: error.currentRevision } : {}),
        })
    }
})

return app
}

export function startServer(options = {}) {
    const port = Number(options.port ?? process.env.API_PORT ?? 3002)
    const app = createApp(options)
    return app.listen(port, () => {
        ;(options.logger || console).log(`API server listening on http://localhost:${port}`)
    })
}

if (process.argv[1] && path.resolve(process.argv[1]) === moduleFilePath) {
    startServer()
}
