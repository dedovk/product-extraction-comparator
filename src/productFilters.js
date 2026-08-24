export function createDefaultProductFilters() {
    return {
        availability: 'all',
        onlyNew: false,
        minPrice: '',
        maxPrice: '',
        groupIds: [],
    }
}

export function getActiveProductFilterCount(filters) {
    return [
        filters.availability !== 'all',
        filters.onlyNew,
        filters.minPrice !== '' || filters.maxPrice !== '',
        filters.groupIds.length > 0,
    ].filter(Boolean).length
}
