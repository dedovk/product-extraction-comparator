import { useEffect, useMemo, useRef, useState } from 'react'
import { createDefaultProductFilters, getActiveProductFilterCount } from '../productFilters'

function ProductFilters({ filters, groups, onApply }) {
    const [isOpen, setIsOpen] = useState(false)
    const [draftFilters, setDraftFilters] = useState(filters)
    const [groupSearch, setGroupSearch] = useState('')
    const containerRef = useRef(null)
    const activeFilterCount = getActiveProductFilterCount(filters)
    const hasInvalidPriceRange = draftFilters.minPrice !== ''
        && draftFilters.maxPrice !== ''
        && Number(draftFilters.minPrice) > Number(draftFilters.maxPrice)
    const visibleGroups = useMemo(() => {
        const query = groupSearch.trim().toLocaleLowerCase()
        const matchingGroups = query
            ? groups.filter((group) => String(group.name || '').toLocaleLowerCase().includes(query))
            : groups

        return [...matchingGroups].sort((firstGroup, secondGroup) => {
            const firstSelected = draftFilters.groupIds.includes(firstGroup.id)
            const secondSelected = draftFilters.groupIds.includes(secondGroup.id)
            return Number(secondSelected) - Number(firstSelected)
        })
    }, [draftFilters.groupIds, groupSearch, groups])

    useEffect(() => {
        function handlePointerDown(event) {
            if (containerRef.current && !containerRef.current.contains(event.target)) setIsOpen(false)
        }

        function handleKeyDown(event) {
            if (event.key === 'Escape') setIsOpen(false)
        }

        document.addEventListener('pointerdown', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    }, [])

    function openFilters() {
        setDraftFilters({ ...filters, groupIds: [...filters.groupIds] })
        setGroupSearch('')
        setIsOpen((currentValue) => !currentValue)
    }

    function updateDraftFilter(name, value) {
        setDraftFilters((currentFilters) => ({ ...currentFilters, [name]: value }))
    }

    function normalizePriceInput(value) {
        const cleanedValue = value.replace(',', '.').replace(/[^\d.]/g, '')
        if (!cleanedValue) return ''

        const hasDecimalPoint = cleanedValue.includes('.')
        const [rawInteger = '', ...decimalParts] = cleanedValue.split('.')
        const integer = rawInteger.replace(/^0+(?=\d)/, '') || '0'
        const decimal = decimalParts.join('').slice(0, 2)

        return hasDecimalPoint ? `${integer}.${decimal}` : integer
    }

    function finishPriceInput(name) {
        setDraftFilters((currentFilters) => {
            const value = currentFilters[name]
            if (value === '') return currentFilters

            const numericValue = Number(value)
            return {
                ...currentFilters,
                [name]: Number.isFinite(numericValue) ? String(numericValue) : '',
            }
        })
    }

    function toggleGroup(groupId) {
        setDraftFilters((currentFilters) => ({
            ...currentFilters,
            groupIds: currentFilters.groupIds.includes(groupId)
                ? currentFilters.groupIds.filter((currentId) => currentId !== groupId)
                : [...currentFilters.groupIds, groupId],
        }))
    }

    function applyFilters() {
        onApply(draftFilters)
        setIsOpen(false)
    }

    return (
        <div className="product-filters" ref={containerRef}>
            <button
                aria-expanded={isOpen}
                className={activeFilterCount ? 'filters-button filters-button--active' : 'filters-button'}
                onClick={openFilters}
                type="button"
            >
                <span aria-hidden="true">☷</span>
                Фільтри
                {activeFilterCount > 0 && <strong>{activeFilterCount}</strong>}
            </button>

            {isOpen && (
                <div className="filters-panel">
                    <div className="filters-panel-header">
                        <div>
                            <span>Каталог</span>
                            <h3>Фільтри товарів</h3>
                        </div>
                        <button aria-label="Закрити фільтри" onClick={() => setIsOpen(false)} type="button">×</button>
                    </div>

                    <fieldset className="filter-section">
                        <legend>Наявність</legend>
                        {[
                            ['all', 'Усі товари'],
                            ['available', 'Є в наявності'],
                            ['missing', 'Немає в наявності'],
                        ].map(([value, label]) => (
                            <label className="filter-option" key={value}>
                                <input
                                    checked={draftFilters.availability === value}
                                    name="availability"
                                    onChange={() => updateDraftFilter('availability', value)}
                                    type="radio"
                                />
                                <span>{label}</span>
                            </label>
                        ))}
                    </fieldset>

                    <label className="filter-option filter-option--standalone">
                        <input
                            checked={draftFilters.onlyNew}
                            onChange={(event) => updateDraftFilter('onlyNew', event.target.checked)}
                            type="checkbox"
                        />
                        <span>Тільки нові товари</span>
                    </label>

                    <fieldset className="filter-section">
                        <legend>Діапазон ціни, UAH</legend>
                        <div className="price-filter-fields">
                            <input
                                aria-label="Мінімальна ціна"
                                inputMode="decimal"
                                onBlur={() => finishPriceInput('minPrice')}
                                onChange={(event) => updateDraftFilter('minPrice', normalizePriceInput(event.target.value))}
                                placeholder="Від"
                                type="text"
                                value={draftFilters.minPrice}
                            />
                            <span>—</span>
                            <input
                                aria-label="Максимальна ціна"
                                inputMode="decimal"
                                onBlur={() => finishPriceInput('maxPrice')}
                                onChange={(event) => updateDraftFilter('maxPrice', normalizePriceInput(event.target.value))}
                                placeholder="До"
                                type="text"
                                value={draftFilters.maxPrice}
                            />
                        </div>
                        {hasInvalidPriceRange && <p className="filter-validation-error">Ціна «Від» не може бути більшою за «До».</p>}
                    </fieldset>

                    <fieldset className="filter-section filter-section--groups">
                        <legend>Групи</legend>
                        <input
                            className="group-filter-search"
                            onChange={(event) => setGroupSearch(event.target.value)}
                            placeholder="Знайти групу"
                            type="search"
                            value={groupSearch}
                        />
                        <div className="filter-group-list">
                            {visibleGroups.map((group) => (
                                <label className="filter-option" key={group.id}>
                                    <input
                                        checked={draftFilters.groupIds.includes(group.id)}
                                        onChange={() => toggleGroup(group.id)}
                                        type="checkbox"
                                    />
                                    <span>{group.name}</span>
                                    <small>{group.items.length}</small>
                                </label>
                            ))}
                            {visibleGroups.length === 0 && <p>Груп не знайдено.</p>}
                        </div>
                    </fieldset>

                    <div className="filters-panel-actions">
                        <button className="filters-reset-button" onClick={() => setDraftFilters(createDefaultProductFilters())} type="button">
                            Скинути
                        </button>
                        <button className="filters-apply-button" disabled={hasInvalidPriceRange} onClick={applyFilters} type="button">
                            Застосувати
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}

export default ProductFilters
