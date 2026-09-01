import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeItem } from './itemNormalizer.js'

test('normalizes feed values and preserves vendor codes with leading zeroes', () => {
    const item = normalizeItem({
        id: 123,
        available: 'false',
        price: '1 299,50',
        vendorCode: '00123',
        images: [' image-a ', 'image-a', 'image-b'],
    }, { isNew: true, trackVendorCode: true })

    assert.deepEqual(item, {
        id: '123',
        xml: '',
        name: 'Без названия',
        name_ua: '',
        availabilityTag: 'Нема в наявності',
        image: 'image-a',
        images: ['image-a', 'image-b'],
        price: 1299.5,
        oldPrice: null,
        currency: 'UAH',
        url: '',
        available: false,
        sourceAvailable: false,
        manualAvailable: null,
        vendor: '',
        isNew: true,
        vendorCode: '00123',
    })
})

test('derives effective availability from a manual override', () => {
    const item = normalizeItem({
        id: 'item-1',
        available: true,
        sourceAvailable: true,
        manualAvailable: false,
        availabilityTag: 'stale value',
    })

    assert.equal(item.available, false)
    assert.equal(item.sourceAvailable, true)
    assert.equal(item.manualAvailable, false)
    assert.equal(item.availabilityTag, 'Нема в наявності')
})

test('clears a redundant manual override', () => {
    const item = normalizeItem({
        available: false,
        sourceAvailable: false,
        manualAvailable: false,
    })

    assert.equal(item.available, false)
    assert.equal(item.manualAvailable, null)
})

test('normalizes legacy items without source availability', () => {
    const item = normalizeItem({ available: false })

    assert.equal(item.available, false)
    assert.equal(item.sourceAvailable, false)
    assert.equal(item.manualAvailable, null)
})

test('does not retain comparison-only fields', () => {
    const item = normalizeItem({
        id: 'item-1',
        matchedItemId: 'old-id',
        previousAvailable: true,
        hadManualAvailabilityOverride: true,
    })

    assert.equal('matchedItemId' in item, false)
    assert.equal('previousAvailable' in item, false)
    assert.equal('hadManualAvailabilityOverride' in item, false)
})

test('ignores vendor codes for suppliers where code tracking is disabled', () => {
    const item = normalizeItem({ vendorCode: '00123' }, { trackVendorCode: false })

    assert.equal('vendorCode' in item, false)
})

test('can normalize frontend items without recreating an XML property', () => {
    const item = normalizeItem({
        id: 'item-1',
        name: 'Frontend item',
        xml: '<offer id="item-1"></offer>',
    }, { includeXml: false })

    assert.equal('xml' in item, false)
})
