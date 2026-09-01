function hasOwn(object, property) {
    return Object.prototype.hasOwnProperty.call(object || {}, property)
}

function normalizeString(value, fallback = '') {
    if (value === undefined || value === null) return fallback
    return String(value).trim()
}

function normalizeBoolean(value, fallback) {
    if (typeof value === 'boolean') return value
    if (value === 'true' || value === '1' || value === 1) return true
    if (value === 'false' || value === '0' || value === 0) return false
    return fallback
}

function normalizeNumber(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback
    const normalizedValue = typeof value === 'string'
        ? value.replace(/\s+/g, '').replace(',', '.')
        : value
    const number = Number(normalizedValue)
    return Number.isFinite(number) ? number : fallback
}

function normalizeImages(images, primaryImage) {
    const normalizedImages = (Array.isArray(images) ? images : images ? [images] : [])
        .map((image) => normalizeString(image))
        .filter(Boolean)
    const normalizedPrimaryImage = normalizeString(primaryImage) || normalizedImages[0] || ''

    return {
        image: normalizedPrimaryImage,
        images: [...new Set(normalizedPrimaryImage
            ? [normalizedPrimaryImage, ...normalizedImages]
            : normalizedImages)],
    }
}

export function getAvailabilityTag(available) {
    return available ? 'Є в наявності' : 'Нема в наявності'
}

function getSourceAvailability(item) {
    return normalizeBoolean(item?.sourceAvailable, normalizeBoolean(item?.available, true))
}

export function hasManualAvailabilityOverride(item) {
    return typeof item?.manualAvailable === 'boolean'
}

export function normalizeVendorCode(value) {
    return normalizeString(value)
}

export function hasVendorCode(item) {
    return hasOwn(item, 'vendorCode')
}

export function normalizeItem(rawItem = {}, options = {}) {
    const sourceAvailable = getSourceAvailability({
        available: normalizeBoolean(rawItem.available, options.defaultAvailable ?? true),
        sourceAvailable: rawItem.sourceAvailable,
    })
    const requestedManualAvailable = normalizeBoolean(rawItem.manualAvailable, null)
    const manualAvailable = requestedManualAvailable === sourceAvailable
        ? null
        : requestedManualAvailable
    const available = manualAvailable ?? sourceAvailable
    const { image, images } = normalizeImages(rawItem.images, rawItem.image)
    const normalizedItem = {
        id: normalizeString(rawItem.id),
        name: normalizeString(rawItem.name) || 'Без названия',
        name_ua: normalizeString(rawItem.name_ua),
        availabilityTag: getAvailabilityTag(available),
        image,
        images,
        price: normalizeNumber(rawItem.price, 0),
        oldPrice: normalizeNumber(rawItem.oldPrice ?? rawItem.oldprice, null),
        currency: normalizeString(rawItem.currency ?? rawItem.currencyId) || 'UAH',
        url: normalizeString(rawItem.url),
        available,
        sourceAvailable,
        manualAvailable,
        vendor: normalizeString(rawItem.vendor),
        isNew: typeof options.isNew === 'boolean' ? options.isNew : rawItem.isNew === true,
    }

    if (options.includeXml !== false) {
        normalizedItem.xml = typeof rawItem.xml === 'string' ? rawItem.xml : ''
    }
    const shouldTrackVendorCode = options.trackVendorCode === true
        || (options.trackVendorCode !== false && hasVendorCode(rawItem))

    if (shouldTrackVendorCode) {
        normalizedItem.vendorCode = normalizeVendorCode(rawItem.vendorCode)
    }

    return normalizedItem
}
