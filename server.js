import express from 'express'
import { XMLParser } from 'fast-xml-parser'
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = express()
// Збільшуємо ліміт для великих експортів (100 MB замість стандартних 100 KB)
app.use(express.json({ limit: '100mb' }))
app.use(express.text({ limit: '100mb' }))
const xmlBodyParser = express.text({
    type: ['application/xml', 'text/xml', 'application/octet-stream'],
    limit: '100mb',
})
const port = Number(process.env.API_PORT || 3002)
const maxWorkspaceLogEntries = 7
const workspaceMutationQueues = new Map()
const databaseDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'DataBase')
const distDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist')
const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) => ['category', 'offer', 'picture', 'param'].includes(name),
})

app.use(express.static(distDirectory))
function asArray(value) {
    return value === undefined ? [] : Array.isArray(value) ? value : [value]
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

    for (const offer of offers) {
        const categoryId = String(offer.categoryId || 'uncategorized')
        const group = groups.get(categoryId) || {
            id: categoryId,
            name: categoryNames.get(categoryId) || 'Без категории',
            items: [],
        }
        const pictures = asArray(offer.picture)
        const available = offer['@_available'] !== 'false'

        group.items.push({
            id: String(offer['@_id']),
            xml: offerXmlById.get(String(offer['@_id'])) || '',
            name: offer.name || 'Без названия',
            name_ua: offer.name_ua || '',
            availabilityTag: getAvailabilityTag(available),
            image: pictures[0] || '',
            images: pictures,
            price: Number(offer.price || 0),
            oldPrice: offer.oldprice ? Number(offer.oldprice) : null,
            currency: offer.currencyId || 'UAH',
            url: offer.url || '',
            available,
            vendor: offer.vendor || '',
            isNew: true,
        })
        groups.set(categoryId, group)
    }
    console.log(`Loaded ${groups.size} groups from the feed`)
    return [...groups.values()]
}

async function loadWorkspaces() {
    await mkdir(databaseDirectory, { recursive: true })
    const files = (await readdir(databaseDirectory)).filter((fileName) => fileName.endsWith('.json'))
    const workspaces = []

    for (const fileName of files) {
        try {
            const storedImport = JSON.parse(await readFile(path.join(databaseDirectory, fileName), 'utf8'))
            workspaces.push({
                id: storedImport.id || `stored-${fileName.replace(/\.json$/i, '')}`,
                name: storedImport.name || fileName.replace(/\.json$/i, ''),
                link: storedImport.link || '',
            })
        } catch (error) {
            console.error(`Skipping invalid database file ${fileName}:`, error)
        }
    }

    return workspaces
}

async function loadWorkspace(workspaceId) {
    const files = (await readdir(databaseDirectory)).filter((fileName) => fileName.endsWith('.json'))

    for (const fileName of files) {
        const storedImport = JSON.parse(await readFile(path.join(databaseDirectory, fileName), 'utf8'))
        const id = storedImport.id || `stored-${fileName.replace(/\.json$/i, '')}`

        if (id === workspaceId) {
            return {
                id,
                name: storedImport.name || fileName.replace(/\.json$/i, ''),
                link: storedImport.link || '',
                groups: asArray(storedImport.groups),
            }
        }
    }

    return null
}

async function loadWorkspaceByName(workspaceName) {
    const files = (await readdir(databaseDirectory)).filter((fileName) => fileName.endsWith('.json'))

    for (const fileName of files) {
        const storedImport = JSON.parse(await readFile(path.join(databaseDirectory, fileName), 'utf8'))

        if (storedImport.name === workspaceName) {
            return storedImport
        }
    }

    return null
}

async function findWorkspaceFileByName(workspaceName) {
    const files = (await readdir(databaseDirectory)).filter((fileName) => fileName.endsWith('.json'))

    for (const fileName of files) {
        const filePath = path.join(databaseDirectory, fileName)
        const workspace = JSON.parse(await readFile(filePath, 'utf8'))

        if (workspace.name === workspaceName || workspace.id === workspaceName) {
            return {
                filePath,
                xmlFilePath: filePath.replace(/\.json$/i, '.xml'),
                logFilePath: filePath.replace(/\.json$/i, '.txt'),
                workspace,
            }
        }
    }

    return null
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
    const storedWorkspace = await findWorkspaceFileByName(workspaceId)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    const [jsonDeleted, xmlDeleted, logDeleted] = await Promise.all([
        deleteFileIfExists(storedWorkspace.filePath),
        deleteFileIfExists(storedWorkspace.xmlFilePath),
        deleteFileIfExists(storedWorkspace.logFilePath),
    ])

    return { jsonDeleted, xmlDeleted, logDeleted }
}

function createLogItem(item, group) {
    return {
        id: String(item?.id || ''),
        name: String(item?.name || ''),
        name_ua: String(item?.name_ua || ''),
        groupId: String(group?.id || ''),
        groupName: String(group?.name || ''),
        available: typeof item?.available === 'boolean' ? item.available : null,
        availabilityTag: String(item?.availabilityTag || ''),
        price: typeof item?.price === 'number' ? item.price : null,
        currency: String(item?.currency || 'UAH'),
    }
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
            console.error(`Unable to read workspace item details from ${fileName}`, error)
        }
    }

    return itemDetails
}

function enrichLogItems(items, itemDetails) {
    return asArray(items).map((item) => {
        const details = itemDetails.get(String(item.id))

        if (!details) return item

        return {
            ...item,
            available: typeof item.available === 'boolean' ? item.available : details.available,
            availabilityTag: item.availabilityTag || details.availabilityTag,
            price: typeof item.price === 'number' ? item.price : details.price,
            currency: item.currency || details.currency,
        }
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

function getAvailabilityTag(available) {
    return available ? 'Є в наявності' : 'Нема в наявності'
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

function enqueueWorkspaceMutation(workspaceName, mutation) {
    const previousMutation = workspaceMutationQueues.get(workspaceName) || Promise.resolve()
    const currentMutation = previousMutation.catch(() => {}).then(mutation)
    const queueTail = currentMutation.catch(() => {})

    workspaceMutationQueues.set(workspaceName, queueTail)
    queueTail.then(() => {
        if (workspaceMutationQueues.get(workspaceName) === queueTail) {
            workspaceMutationQueues.delete(workspaceName)
        }
    })

    return currentMutation
}

async function updateItemAvailability(workspaceName, itemId, isAvailable) {
    const storedWorkspace = await findWorkspaceFileByName(workspaceName)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    const groups = asArray(storedWorkspace.workspace.groups).map((group) => ({
        ...group,
        items: asArray(group.items),
    }))
    let updatedItem = null

    for (const group of groups) {
        const item = group.items.find((groupItem) => String(groupItem.id) === itemId)

        if (!item) continue

        if (typeof item.xml !== 'string' || !item.xml.trim()) {
            throw new Error('Item XML is missing. Re-import the workspace before changing availability.')
        }

        const updatedItemXml = updateOfferAvailabilityXml(item.xml, itemId, isAvailable)
        item.available = isAvailable
        item.availabilityTag = getAvailabilityTag(isAvailable)
        item.xml = updatedItemXml

        updatedItem = item
        break
    }

    if (!updatedItem) {
        throw new Error('Item not found in workspace')
    }

    const updatedWorkspace = {
        ...storedWorkspace.workspace,
        groups,
        updatedAt: new Date().toISOString(),
    }

    await writeFile(storedWorkspace.filePath, JSON.stringify(updatedWorkspace, null, 2), 'utf8')

    return {
        item: {
            id: String(updatedItem.id),
            available: updatedItem.available,
            availabilityTag: updatedItem.availabilityTag,
            xml: updatedItem.xml || '',
        },
        updatedAt: updatedWorkspace.updatedAt,
    }
}

async function updateWorkspaceGroups(workspaceName, itemsToAdd, itemsToRemove, itemsToUpdate) {
    const storedWorkspace = await findWorkspaceFileByName(workspaceName)

    if (!storedWorkspace) {
        throw new Error('Workspace not found')
    }

    let groups = asArray(storedWorkspace.workspace.groups).map((group) => ({
        ...group,
        items: asArray(group.items).map((item) => ({
            ...item,
            isNew: false,
        })),
    }))
    const changes = { added: [], removed: [], updated: [] }

    const itemIdsToRemove = new Set(
        asArray(itemsToRemove).flatMap((group) => asArray(group?.items))
            .map((item) => String(item?.id || ''))
            .filter(Boolean),
    )

    if (itemIdsToRemove.size > 0) {
        for (const group of groups) {
            for (const item of group.items) {
                if (itemIdsToRemove.has(String(item.id))) {
                    changes.removed.push(createLogItem(item, group))
                }
            }
        }

        groups = groups
            .map((group) => ({
                ...group,
                items: group.items.filter((item) => !itemIdsToRemove.has(String(item.id))),
            }))
            .filter((group) => group.items.length > 0)
    }

    for (const incomingGroup of asArray(itemsToUpdate)) {
        for (const incomingItem of asArray(incomingGroup?.items)) {
            const matchedItemId = String(incomingItem?.matchedItemId || incomingItem?.id || '').trim()
            const matchedItemNames = getItemNames(incomingItem)
            let matchedItem
            let matchedGroup

            for (const group of groups) {
                const item = group.items.find((candidate) => {
                    const idMatches = matchedItemId && String(candidate.id) === matchedItemId
                    const candidateNames = getItemNames(candidate)
                    const nameMatches = matchedItemNames.some((name) => candidateNames.includes(name))
                    return idMatches || nameMatches
                })

                if (item) {
                    matchedItem = item
                    matchedGroup = group
                    break
                }
            }

            if (!matchedItem) {
                throw new Error(`Unable to find item ${incomingItem?.id || matchedItemId} for update`)
            }

            if (typeof incomingItem.available !== 'boolean') {
                throw new Error(`Item ${incomingItem.id} does not contain a valid availability value`)
            }

            if (typeof incomingItem.xml !== 'string' || !incomingItem.xml.trim()) {
                throw new Error(`Item ${incomingItem.id} does not contain XML data`)
            }

            const previousAvailable = matchedItem.available
            matchedItem.available = incomingItem.available
            matchedItem.availabilityTag = getAvailabilityTag(incomingItem.available)
            matchedItem.xml = String(matchedItem.id) === String(incomingItem.id)
                ? incomingItem.xml
                : updateOfferAvailabilityXml(matchedItem.xml, matchedItem.id, incomingItem.available)
            matchedItem.isNew = false
            changes.updated.push({
                ...createLogItem(matchedItem, matchedGroup),
                previousAvailable,
                previousAvailabilityTag: typeof previousAvailable === 'boolean'
                    ? getAvailabilityTag(previousAvailable)
                    : '',
            })
        }
    }

    for (const incomingGroup of asArray(itemsToAdd)) {
        const groupId = String(incomingGroup.id || '')
        if (!groupId) continue
        const incomingItems = asArray(incomingGroup.items)
            .filter((item) => item && item.id)
            .map((item) => ({
                ...item,
                isNew: true,
            }))
        if (incomingItems.length === 0) continue

        const existingGroup = groups.find((group) => String(group.id) === groupId)
        if (!existingGroup) {
            groups.push({
                ...incomingGroup,
                id: groupId,
                items: incomingItems,
            })
            changes.added.push(...incomingItems.map((item) => createLogItem(item, incomingGroup)))
            continue
        }

        const existingItemIds = new Set(existingGroup.items.map((item) => String(item.id)))
        const newItems = incomingItems.filter((item) => {
            const itemId = String(item.id || '')
            return itemId && !existingItemIds.has(itemId)
        })

        existingGroup.items.push(...newItems)
        changes.added.push(...newItems.map((item) => createLogItem(item, existingGroup)))
    }

    const timestamp = new Date().toISOString()
    const updatedWorkspace = {
        ...storedWorkspace.workspace,
        groups,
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
            console.error('Unable to roll back workspace after log write failure', rollbackError)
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

    const response = await fetch(sourceUrl)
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

function findAvailabilityUpdates(feedGroups, workspace) {
    const existingItemIndex = indexWorkspaceItems(workspace)

    return asArray(feedGroups)
        .map((group) => ({
            ...group,
            items: asArray(group.items).flatMap((item) => {
                const match = findMatchingWorkspaceItem(item, existingItemIndex)
                if (!match || match.item.available === item.available) return []

                return [{
                    ...item,
                    isNew: false,
                    matchedItemId: String(match.item.id),
                    previousAvailable: match.item.available,
                    previousAvailabilityTag: getAvailabilityTag(match.item.available),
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
        items: asArray(group.items).map((item) => ({
            ...item,
            isNew: true,
        })),
    }))
}

function getExportItemIds(body) {
    if (Array.isArray(body?.itemIds)) {
        return body.itemIds.map(String).filter(Boolean)
    }

    if (Array.isArray(body?.groups)) {
        return body.groups
            .flatMap((group) => asArray(group?.items))
            .map((item) => String(item?.id || ''))
            .filter(Boolean)
    }

    return []
}

function getExportItemXmlById(body) {
    const itemXmlById = new Map()

    if (!Array.isArray(body?.groups)) {
        return itemXmlById
    }

    for (const group of body.groups) {
        for (const item of asArray(group?.items)) {
            const itemId = String(item?.id || '')
            const itemXml = typeof item?.xml === 'string' ? item.xml.trim() : ''

            if (itemId && itemXml) {
                itemXmlById.set(itemId, itemXml)
            }
        }
    }

    return itemXmlById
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

async function compareWorkspaceGroups(feedGroups, workspaceName) {
    const workspace = await loadWorkspaceByName(workspaceName)

    if (!workspace) {
        throw new Error('Workspace not found')
    }

    const existingItemIdentity = getWorkspaceItemIdentity(workspace)
    const feedItemIdentity = getWorkspaceItemIdentity({ groups: feedGroups })

    return {
        added: markGroupsAsNew(filterGroupsByMissingItems(feedGroups, existingItemIdentity)),
        removed: filterGroupsByMissingItems(workspace.groups, feedItemIdentity),
        updated: findAvailabilityUpdates(feedGroups, workspace),
    }
}

async function compareWorkspaceItems(link, workspaceName) {
    return compareWorkspaceGroups(await loadFeedGroups(link), workspaceName)
}

async function saveImportedWorkspace(name, feed, source = {}) {
    const { groups: sourceGroups, shop, xml } = feed
    const workspaceName = name || shop.name || shop.company || 'Imported workspace'
    const workspace = {
        id: `import-${Date.now()}`,
        name: workspaceName,
        link: source.link || '',
        sourceFileName: source.fileName || '',
        groups: sourceGroups,
    }
    const fileName = `${slugify(workspaceName)}-${Date.now()}.json`
    const filePath = path.join(databaseDirectory, fileName)
    const xmlFilePath = filePath.replace(/\.json$/i, '.xml')

    await mkdir(databaseDirectory, { recursive: true })
    await writeFile(filePath, JSON.stringify({ ...workspace, importedAt: new Date().toISOString() }, null, 2), 'utf8')
    await writeFile(xmlFilePath, xml, 'utf8')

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
        console.error(error)
        response.status(500).json({ error: 'Unable to load workspaces' })
    }
})

app.get('/api/workspaces/:workspaceId', async (request, response) => {
    try {
        const workspace = await loadWorkspace(request.params.workspaceId)

        if (!workspace) {
            return response.status(404).json({ error: 'Workspace not found' })
        }

        return response.json({ workspace })
    } catch (error) {
        console.error(error)
        return response.status(500).json({ error: 'Unable to load workspace' })
    }
})

app.get('/api/workspaces/:workspaceId/logs', async (request, response) => {
    try {
        const storedWorkspace = await findWorkspaceFileByName(request.params.workspaceId)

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
        console.error(error)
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
        return response.status(200).json({ success: true, workspaceId, deletedFiles })
    } catch (error) {
        console.error(error)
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
        return response.status(200).json(result)
    } catch (error) {
        console.error(error)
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
        return response.status(200).json(result)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to import the workspace' })
    }
})

app.post('/api/workspaces/import-file', xmlBodyParser, async (request, response) => {
    const name = typeof request.query?.name === 'string' ? request.query.name.trim() : ''

    try {
        const result = await importGroupsFromXml(name, request.body, getUploadedFileName(request))
        return response.status(200).json(result)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to import the XML file' })
    }
})

app.post('/api/workspaces/compare', async (request, response) => {
    const link = typeof request.body?.link === 'string' ? request.body.link.trim() : ''
    const workspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''

    if (!link || !workspaceName) {
        return response.status(400).json({ error: 'Link and workspaceName are required' })
    }

    try {
        const newItems = await compareWorkspaceItems(link, workspaceName)
        return response.status(200).json(newItems)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to compare workspace items' })
    }
})

app.post('/api/workspaces/compare-file', xmlBodyParser, async (request, response) => {
    const workspaceName = typeof request.query?.workspaceName === 'string'
        ? request.query.workspaceName.trim()
        : ''

    if (!workspaceName) {
        return response.status(400).json({ error: 'workspaceName is required' })
    }

    try {
        const feedGroups = parseFeedXml(request.body).groups
        const changes = await compareWorkspaceGroups(feedGroups, workspaceName)
        return response.status(200).json(changes)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to compare the XML file' })
    }
})

app.post('/api/workspaces/update', async (request, response) => {
    const workspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''
    const itemsToAdd = request.body?.itemsToAdd ?? request.body?.groups ?? []
    const itemsToRemove = request.body?.itemsToRemove ?? []
    const itemsToUpdate = request.body?.itemsToUpdate ?? []

    if (!workspaceName || !Array.isArray(itemsToAdd) || !Array.isArray(itemsToRemove) || !Array.isArray(itemsToUpdate)) {
        return response.status(400).json({ error: 'workspaceName, itemsToAdd, itemsToRemove and itemsToUpdate arrays are required' })
    }

    try {
        const result = await enqueueWorkspaceMutation(
            workspaceName,
            () => updateWorkspaceGroups(workspaceName, itemsToAdd, itemsToRemove, itemsToUpdate),
        )
        return response.status(200).json(result)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to update workspace' })
    }
})

app.post('/api/items/availability', async (request, response) => {
    const itemId = typeof request.body?.id === 'string' || typeof request.body?.id === 'number'
        ? String(request.body.id).trim()
        : ''
    const workspaceName = typeof request.body?.workspace === 'string' ? request.body.workspace.trim() : ''
    const isAvailable = request.body?.isAvailable

    if (!itemId || !workspaceName || typeof isAvailable !== 'boolean') {
        return response.status(400).json({ error: 'id, workspace, and boolean isAvailable are required' })
    }

    try {
        const result = await enqueueWorkspaceMutation(
            workspaceName,
            () => updateItemAvailability(workspaceName, itemId, isAvailable),
        )
        return response.status(200).json(result)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to update item availability' })
    }
})

app.post('/api/workspaces/export', async (request, response) => {
    const workspaceName = typeof request.body?.workspaceName === 'string' ? request.body.workspaceName.trim() : ''
    const itemIds = getExportItemIds(request.body)

    if (!workspaceName || itemIds.length === 0) {
        return response.status(400).json({ error: 'workspaceName and selected itemIds or groups are required' })
    }

    try {
        const storedWorkspace = await findWorkspaceFileByName(workspaceName)
        if (!storedWorkspace) {
            return response.status(400).json({ error: 'Workspace not found' })
        }

        const initialXml = await readFile(storedWorkspace.xmlFilePath, 'utf8')
        const selectedItemIds = new Set(itemIds.map(String))
        const incomingItemXmlById = getExportItemXmlById(request.body)

        // Будуємо мап товарів тільки для вибраних ID
        const selectedItems = []
        const offerPattern = /<offer\b[^>]*\bid=["']([^"']+)["'][^>]*>[\s\S]*?<\/offer>/gi
        let match

        while ((match = offerPattern.exec(initialXml)) !== null) {
            const offerId = String(match[1])
            if (selectedItemIds.has(offerId)) {
                selectedItems.push({ id: offerId, xml: match[0] })
            }
        }

        for (const itemId of selectedItemIds) {
            if (!selectedItems.some((item) => item.id === itemId) && incomingItemXmlById.has(itemId)) {
                selectedItems.push({ id: itemId, xml: incomingItemXmlById.get(itemId) })
            }
        }

        if (selectedItems.length === 0) {
            return response.status(400).json({ error: 'No matching items found in workspace' })
        }

        const xml = replaceOffersInXml(initialXml, selectedItems)
        const fileName = `${slugify(workspaceName)}-selected.xml`

        response.setHeader('Content-Type', 'application/xml; charset=utf-8')
        response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        response.setHeader('Content-Length', Buffer.byteLength(xml, 'utf8'))
        return response.status(200).send(xml)
    } catch (error) {
        console.error(error)
        return response.status(400).json({ error: error.message || 'Unable to export workspace items' })
    }
})

app.listen(port, () => {
    console.log(`API server listening on http://localhost:${port}`)
})
