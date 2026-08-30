function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

export function createFeed({
    shopName = 'Test shop',
    shopUrl = 'https://example.test/',
    categories = [{ id: 'group-1', name: 'Test group' }],
    offers = [],
} = {}) {
    const categoryXml = categories
        .map((category) => `<category id="${escapeXml(category.id)}">${escapeXml(category.name)}</category>`)
        .join('')
    const offerXml = offers.map((offer) => {
        const pictures = (offer.images || []).map((image) => `<picture>${escapeXml(image)}</picture>`).join('')
        const vendorCode = offer.vendorCode === undefined
            ? ''
            : `<vendorCode>${escapeXml(offer.vendorCode)}</vendorCode>`
        const nameUa = offer.name_ua ? `<name_ua>${escapeXml(offer.name_ua)}</name_ua>` : ''

        return `<offer id="${escapeXml(offer.id)}" available="${offer.available === false ? 'false' : 'true'}">`
            + `<name>${escapeXml(offer.name || offer.id)}</name>${nameUa}`
            + `<categoryId>${escapeXml(offer.categoryId || categories[0]?.id || 'uncategorized')}</categoryId>`
            + `${pictures}<price>${escapeXml(offer.price ?? 100)}</price>`
            + `<currencyId>${escapeXml(offer.currency || 'UAH')}</currencyId>${vendorCode}</offer>`
    }).join('')

    return `<?xml version="1.0" encoding="UTF-8"?>`
        + `<yml_catalog><shop><name>${escapeXml(shopName)}</name><url>${escapeXml(shopUrl)}</url>`
        + `<categories>${categoryXml}</categories><offers>${offerXml}</offers></shop></yml_catalog>`
}

export const iMaxiShop = {
    shopName: 'Інтернет-магазин i-maxi.com.ua',
    shopUrl: 'https://i-maxi.com.ua/',
}
