import { useEffect, useMemo, useState } from 'react'
import { getAvailabilityTag } from '../../shared/itemNormalizer'
import { createItemIdSet, getItemSelectionKey } from '../itemSelection'

function GroupList({ groups, showPrice = true, onSelectionChange, onAvailabilityChange, pendingAvailabilityItemIds, showSelectAll = false, showSelectionCount = false, selectedItemIds, onSelectedItemIdsChange, expandAllGroups = false, onShowSelected }) {
    const [localSelectedItems, setLocalSelectedItems] = useState([])
    const [expandedGroups, setExpandedGroups] = useState(new Set())
    const selectedItems = Array.isArray(selectedItemIds) ? selectedItemIds : localSelectedItems

    const selectedItemSet = useMemo(
        () => createItemIdSet(selectedItems),
        [selectedItems]
    )
    const allItemIds = useMemo(
        () => groups.flatMap((group) => group.items.map((item) => getItemSelectionKey(item.id))),
        [groups]
    )
    const availableItemIds = useMemo(() => new Set(allItemIds), [allItemIds])
    const activeSelectedItems = useMemo(
        () => selectedItems
            .map(getItemSelectionKey)
            .filter((itemId) => availableItemIds.has(itemId)),
        [availableItemIds, selectedItems]
    )
    const activeSelectedItemSet = useMemo(
        () => new Set(activeSelectedItems),
        [activeSelectedItems]
    )

    useEffect(() => {
        const selectedGroups = groups
            .map((group) => ({
                ...group,
                items: group.items.filter((item) => activeSelectedItemSet.has(getItemSelectionKey(item.id))),
            }))
            .filter((group) => group.items.length > 0)

        if (!Array.isArray(selectedItemIds)) onSelectionChange?.(selectedGroups)
    }, [groups, activeSelectedItemSet, onSelectionChange, selectedItemIds])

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
            const itemKey = getItemSelectionKey(itemId)
            const nextItemSet = createItemIdSet(currentItems)

            if (nextItemSet.has(itemKey)) {
                nextItemSet.delete(itemKey)
            } else {
                nextItemSet.add(itemKey)
            }

            return [...nextItemSet]
        })
    }

    function toggleGroup(group) {
        const groupItemIds = group.items.map((item) => getItemSelectionKey(item.id))
        const groupItemIdSet = new Set(groupItemIds)

        updateSelectedItems((currentItems) => {
            const nextItemSet = createItemIdSet(currentItems)
            const allSelected = groupItemIds.every((itemId) => nextItemSet.has(itemId))

            if (allSelected) {
                return currentItems
                    .map(getItemSelectionKey)
                    .filter((itemId) => !groupItemIdSet.has(itemId))
            }

            for (const itemId of groupItemIds) nextItemSet.add(itemId)

            return [...nextItemSet]
        })
    }

    function toggleAllItems() {
        const allItemIdSet = new Set(allItemIds)
        updateSelectedItems((currentItems) => {
            const nextItemSet = createItemIdSet(currentItems)
            const allSelected = allItemIds.every((itemId) => nextItemSet.has(itemId))

            if (allSelected) {
                return currentItems
                    .map(getItemSelectionKey)
                    .filter((itemId) => !allItemIdSet.has(itemId))
            }

            for (const itemId of allItemIds) nextItemSet.add(itemId)

            return [...nextItemSet]
        })
    }

    const allItemsSelected = allItemIds.length > 0 && allItemIds.every((itemId) => activeSelectedItemSet.has(itemId))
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
                            aria-label={`Переглянути вибрані товари: ${selectedItemSet.size}`}
                            aria-live="polite"
                            className="group-list-selection-count"
                            disabled={selectedItemSet.size === 0}
                            onClick={onShowSelected}
                            type="button"
                        >
                            <strong>{selectedItemSet.size}</strong> вибрано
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
                            const selectedGroupItemCount = group.items.reduce(
                                (count, item) => count + (activeSelectedItemSet.has(getItemSelectionKey(item.id)) ? 1 : 0),
                                0,
                            )
                            const allSelected = group.items.length > 0 && selectedGroupItemCount === group.items.length
                            const partiallySelected = selectedGroupItemCount > 0 && !allSelected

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
                                            checked={activeSelectedItemSet.has(getItemSelectionKey(item.id))}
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
