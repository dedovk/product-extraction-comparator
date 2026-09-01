export function getItemSelectionKey(itemId) {
    return String(itemId)
}

export function createItemIdSet(itemIds) {
    return new Set(itemIds.map(getItemSelectionKey))
}
