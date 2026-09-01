import { useEffect, useMemo, useState } from 'react'
import { getAvailabilityTag } from '../../shared/itemNormalizer'

function GroupList({ groups, showPrice = true, onSelectionChange, onAvailabilityChange, pendingAvailabilityItemIds, showSelectAll = false, showSelectionCount = false, selectedItemIds, onSelectedItemIdsChange, expandAllGroups = false, onShowSelected }) {
    const [localSelectedItems, setLocalSelectedItems] = useState([])
    const [expandedGroups, setExpandedGroups] = useState(new Set())
    const selectedItems = Array.isArray(selectedItemIds) ? selectedItemIds : localSelectedItems

    const availableItemIds = useMemo(
        () => new Set(groups.flatMap((group) => group.items.map((item) => item.id))),
        [groups]
    )
    const activeSelectedItems = useMemo(
        () => selectedItems.filter((itemId) => availableItemIds.has(itemId)),
        [availableItemIds, selectedItems]
    )

    useEffect(() => {
        const selectedIds = new Set(activeSelectedItems)
        const selectedGroups = groups
            .map((group) => ({
                ...group,
                items: group.items.filter((item) => selectedIds.has(item.id)),
            }))
            .filter((group) => group.items.length > 0)

        if (!Array.isArray(selectedItemIds)) onSelectionChange?.(selectedGroups)
    }, [groups, activeSelectedItems, onSelectionChange, selectedItemIds])

    function updateSelectedItems(updater) {
        const nextItems = typeof updater === 'function' ? updater(selectedItems) : updater

        if (Array.isArray(selectedItemIds)) {
            onSelectedItemIdsChange?.(nextItems)
        } else {
            setLocalSelectedItems(nextItems)
        }
    }

    function formatPrice(item) {
        if (typeof item.price === 'number') {
            return `${item.price.toLocaleString('uk-UA')} ${item.currency || 'UAH'}`
        }

        return item.price
    }

    function getItemDisplayName(item) {
        return item.name || item.name_ua || 'Без назви'
    }

    function changeAvailability(item, value) {
        Promise.resolve(onAvailabilityChange?.(item.id, value === 'true')).catch((error) => {
            console.error(error)
        })
    }

    function isAvailabilityPending(itemId) {
        return pendingAvailabilityItemIds?.has(String(itemId)) === true
    }

    function toggleItem(itemId) {
        updateSelectedItems((currentItems) => {
            const nextItems = currentItems.includes(itemId)
                ? currentItems.filter((currentItem) => currentItem !== itemId)
                : [...currentItems, itemId]

            return nextItems
        })
    }

    function toggleGroup(group) {
        const groupItemIds = group.items.map((item) => item.id)
        const allSelected = groupItemIds.every((itemId) => activeSelectedItems.includes(itemId))

        updateSelectedItems((currentItems) => {
            const nextItems = allSelected
                ? currentItems.filter((itemId) => !groupItemIds.includes(itemId))
                : [...new Set([...currentItems, ...groupItemIds])]

            return nextItems
        })
    }

    function toggleAllItems() {
        const allItemIds = groups.flatMap((group) => group.items.map((item) => item.id))
        const allSelected = allItemIds.length > 0 && allItemIds.every((itemId) => selectedItems.includes(itemId))
        const nextItems = allSelected
            ? selectedItems.filter((itemId) => !allItemIds.includes(itemId))
            : [...new Set([...selectedItems, ...allItemIds])]

        updateSelectedItems(nextItems)
    }

    const allItemIds = groups.flatMap((group) => group.items.map((item) => item.id))
    const allItemsSelected = allItemIds.length > 0 && allItemIds.every((itemId) => activeSelectedItems.includes(itemId))
    const totalItems = groups.reduce((total, group) => total + group.items.length, 0)

    function toggleExpandedGroup(groupId) {
        setExpandedGroups((currentGroups) => {
            const nextGroups = new Set(currentGroups)

            if (expandAllGroups) {
                if (nextGroups.has(groupId)) {
                    nextGroups.delete(groupId)
                } else {
                    nextGroups.add(groupId)
                }
            } else if (nextGroups.has(groupId)) {
                nextGroups.delete(groupId)
            } else {
                nextGroups.add(groupId)
            }

            return nextGroups
        })
    }

    function isGroupExpanded(groupId) {
        return expandAllGroups
            ? !expandedGroups.has(groupId)
            : expandedGroups.has(groupId)
    }

    return (
        <div className="group-list" aria-label="Групи">
            <div className="group-list-toolbar">
                <span className="group-list-label">
                    <span><strong>{groups.length}</strong> груп</span>
                    <span><strong>{totalItems}</strong> товарів</span>
                    {showSelectionCount && (
                        <button
                            aria-label={`Переглянути вибрані товари: ${selectedItems.length}`}
                            aria-live="polite"
                            className="group-list-selection-count"
                            disabled={selectedItems.length === 0}
                            onClick={onShowSelected}
                            type="button"
                        >
                            <strong>{selectedItems.length}</strong> вибрано
                        </button>
                    )}
                </span>
                {showSelectAll && (
                    <button className="select-all-button" onClick={toggleAllItems} type="button">
                        {allItemsSelected ? 'Зняти вибір з усіх' : 'Вибрати все'}
                    </button>
                )}
            </div>
            {groups.map((group) => (
                <section className="group" key={group.id}>
                    <div className="group-heading">
                        <button
                            aria-expanded={isGroupExpanded(group.id)}
                            aria-label={`${isGroupExpanded(group.id) ? 'Сховати' : 'Показати'} товари групи ${group.name}`}
                            className="group-expand-button"
                            onClick={() => toggleExpandedGroup(group.id)}
                            type="button"
                        >
                            <span aria-hidden="true">›</span>
                        </button>
                        {(() => {
                            const selectedGroupItems = group.items.filter((item) => activeSelectedItems.includes(item.id))
                            const allSelected = group.items.length > 0 && selectedGroupItems.length === group.items.length
                            const partiallySelected = selectedGroupItems.length > 0 && !allSelected

                            return (
                                <label className="item-checkbox group-checkbox" aria-label={`Вибрати всі товари групи ${group.name}`}>
                                    <input
                                        checked={allSelected}
                                        onChange={() => toggleGroup(group)}
                                        ref={(element) => {
                                            if (element) element.indeterminate = partiallySelected
                                        }}
                                        type="checkbox"
                                    />
                                    <span className="checkbox-ui" aria-hidden="true" />
                                </label>
                            )
                        })()}
                        <h2>{group.name}</h2>
                        <span className="item-count">{group.items.length} товарів</span>
                    </div>
                    {isGroupExpanded(group.id) && (
                        <ul className="subgroup-list">
                            {group.items.map((item) => (
                                <li className="subgroup-item" key={item.id}>
                                    <label className="item-checkbox" aria-label={`Вибрати ${getItemDisplayName(item)}`}>
                                        <input
                                            checked={activeSelectedItems.includes(item.id)}
                                            onChange={() => toggleItem(item.id)}
                                            type="checkbox"
                                        />
                                        <span className="checkbox-ui" aria-hidden="true" />
                                    </label>
                                    {item.image ? (
                                        <img
                                            alt={getItemDisplayName(item)}
                                            className="item-image"
                                            decoding="async"
                                            height="42"
                                            loading="lazy"
                                            src={item.image}
                                            width="42"
                                        />
                                    ) : (
                                        <span className="item-image item-image--placeholder" aria-hidden="true" />
                                    )}
                                    <span className="item-name">
                                        <span className="item-name-text">{getItemDisplayName(item)}</span>
                                        {item.isNew === true && <span className="item-new-tag">Новий</span>}
                                        {item.vendorCode && (
                                            <span className="item-vendor-code" title={`Код постачальника: ${item.vendorCode}`}>
                                                {item.vendorCode}
                                            </span>
                                        )}
                                        {typeof item.manualAvailable === 'boolean' && (
                                            <span className="item-manual-availability-tag">Змінено вручну</span>
                                        )}
                                        {item.hadManualAvailabilityOverride && typeof item.previousEffectiveAvailable === 'boolean' && (
                                            <span className="item-manual-availability-tag">
                                                Зараз вручну: {getAvailabilityTag(item.previousEffectiveAvailable)}
                                            </span>
                                        )}
                                        {typeof item.previousAvailable === 'boolean' && item.previousAvailable !== item.available && (
                                            <span className="item-availability-before">
                                                Було: {item.previousAvailabilityTag || getAvailabilityTag(item.previousAvailable)}
                                            </span>
                                        )}
                                        {onAvailabilityChange ? (
                                            <select
                                                aria-label={`Змінити наявність ${getItemDisplayName(item)}`}
                                                aria-busy={isAvailabilityPending(item.id)}
                                                className={`item-availability-tag item-availability-select ${item.available ? 'item-availability-tag--available' : 'item-availability-tag--missing'}`}
                                                disabled={isAvailabilityPending(item.id)}
                                                onChange={(event) => changeAvailability(item, event.target.value)}
                                                value={item.available ? 'true' : 'false'}
                                            >
                                                <option value="true">Є в наявності</option>
                                                <option value="false">Нема в наявності</option>
                                            </select>
                                        ) : (
                                            <span className={`item-availability-tag ${item.available ? 'item-availability-tag--available' : 'item-availability-tag--missing'}`}>
                                                {item.availabilityTag || getAvailabilityTag(item.available)}
                                            </span>
                                        )}
                                        {isAvailabilityPending(item.id) && (
                                            <span className="item-availability-saving" role="status">Збереження…</span>
                                        )}
                                    </span>
                                    {showPrice && <span className="item-price">{formatPrice(item)}</span>}
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            ))}
        </div>
    )
}

export default GroupList
