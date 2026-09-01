import { useEffect, useMemo, useState } from 'react'
import { createItemIdSet, getItemSelectionKey } from '../itemSelection'
import GroupList from './GroupList'
import ImportSourcePicker from './ImportSourcePicker'

const emptyGroups = []

function getGroupItemIds(groups) {
    return groups.flatMap((group) => group.items.map((item) => getItemSelectionKey(item.id)))
}

function filterGroupsByItemIds(groups, itemIds) {
    const selectedIds = createItemIdSet(itemIds)

    return groups
        .map((group) => ({
            ...group,
            items: group.items.filter((item) => selectedIds.has(getItemSelectionKey(item.id))),
        }))
        .filter((group) => group.items.length > 0)
}

function ImportDialog({ onClose, onCompare, onAdd, onDownload, workspaceId }) {
    const [sourceType, setSourceType] = useState('link')
    const [link, setLink] = useState('')
    const [file, setFile] = useState(null)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [isApplying, setIsApplying] = useState(false)
    const [submitError, setSubmitError] = useState('')
    const [comparisonResult, setComparisonResult] = useState(null)
    const [selectedAddedItemIds, setSelectedAddedItemIds] = useState([])
    const [selectedRemovedItemIds, setSelectedRemovedItemIds] = useState([])
    const [selectedUpdatedItemIds, setSelectedUpdatedItemIds] = useState([])
    const [expandedSections, setExpandedSections] = useState(new Set(['added', 'updated', 'removed']))
    const selectedAddedItemIdSet = useMemo(
        () => createItemIdSet(selectedAddedItemIds),
        [selectedAddedItemIds],
    )
    const selectedRemovedItemIdSet = useMemo(
        () => createItemIdSet(selectedRemovedItemIds),
        [selectedRemovedItemIds],
    )
    const selectedUpdatedItemIdSet = useMemo(
        () => createItemIdSet(selectedUpdatedItemIds),
        [selectedUpdatedItemIds],
    )
    const addedGroups = comparisonResult?.added || emptyGroups
    const removedGroups = comparisonResult?.removed || emptyGroups
    const updatedGroups = comparisonResult?.updated || emptyGroups
    const addedItemIds = useMemo(() => getGroupItemIds(addedGroups), [addedGroups])
    const removedItemIds = useMemo(() => getGroupItemIds(removedGroups), [removedGroups])
    const updatedItemIds = useMemo(() => getGroupItemIds(updatedGroups), [updatedGroups])
    const hasComparison = comparisonResult !== null
    const hasNewItems = addedGroups.length > 0
    const hasRemovedItems = removedGroups.length > 0
    const hasUpdatedItems = updatedGroups.length > 0
    const hasResults = hasNewItems || hasRemovedItems || hasUpdatedItems
    const totalAddedItems = addedItemIds.length
    const totalRemovedItems = removedItemIds.length
    const totalUpdatedItems = updatedItemIds.length
    const totalComparisonItems = totalAddedItems + totalUpdatedItems + totalRemovedItems
    const totalSelectedItems = selectedAddedItemIdSet.size + selectedUpdatedItemIdSet.size + selectedRemovedItemIdSet.size
    const allComparisonItemsSelected = totalComparisonItems > 0 && totalSelectedItems === totalComparisonItems

    function resetComparison() {
        setComparisonResult(null)
        setSelectedAddedItemIds([])
        setSelectedRemovedItemIds([])
        setSelectedUpdatedItemIds([])
    }

    function changeSourceType(nextSourceType) {
        setSourceType(nextSourceType)
        setSubmitError('')
        resetComparison()
    }

    function changeLink(nextLink) {
        setLink(nextLink)
        resetComparison()
    }

    function changeFile(nextFile) {
        setFile(nextFile)
        resetComparison()
    }

    useEffect(() => {
        function handleKeyDown(event) {
            if (event.key === 'Escape') {
                onClose()
            }
        }

        document.addEventListener('keydown', handleKeyDown)
        return () => document.removeEventListener('keydown', handleKeyDown)
    }, [onClose])

    async function handleSubmit(event) {
        event.preventDefault()

        if (sourceType === 'file' ? !file : !link.trim()) return

        setIsSubmitting(true)
        setSubmitError('')
        resetComparison()

        try {
            const result = await onCompare({
                type: sourceType,
                link: link.trim(),
                file,
            }, workspaceId)
            setComparisonResult({
                comparisonId: result?.comparisonId,
                baseRevision: result?.baseRevision,
                added: result?.added || [],
                removed: result?.removed || [],
                updated: result?.updated || [],
            })
        } catch (error) {
            setSubmitError(error.message)
        } finally {
            setIsSubmitting(false)
        }
    }

    async function handleApply() {
        if (!selectedAddedItemIds.length && !selectedRemovedItemIds.length && !selectedUpdatedItemIds.length) return

        setIsApplying(true)
        setSubmitError('')

        try {
            await onAdd({
                comparisonId: comparisonResult?.comparisonId,
                baseRevision: comparisonResult?.baseRevision,
                selectedItemIds: {
                    added: selectedAddedItemIds,
                    removed: selectedRemovedItemIds,
                    updated: selectedUpdatedItemIds,
                },
            })
        } catch (error) {
            setSubmitError(error.message)
            if (error.code === 'COMPARISON_EXPIRED'
                || error.code === 'WORKSPACE_CHANGED'
                || error.code === 'WORKSPACE_ITEM_CHANGED') {
                resetComparison()
            }
        } finally {
            setIsApplying(false)
        }
    }

    function toggleAllComparisonItems() {
        if (allComparisonItemsSelected) {
            setSelectedAddedItemIds([])
            setSelectedUpdatedItemIds([])
            setSelectedRemovedItemIds([])
            return
        }

        setSelectedAddedItemIds(addedItemIds)
        setSelectedUpdatedItemIds(updatedItemIds)
        setSelectedRemovedItemIds(removedItemIds)
    }

    function toggleSection(section) {
        setExpandedSections((currentSections) => {
            const nextSections = new Set(currentSections)
            if (nextSections.has(section)) {
                nextSections.delete(section)
            } else {
                nextSections.add(section)
            }
            return nextSections
        })
    }

    function renderComparisonSection(section, title, groups, itemIds, selectedIds, selectedIdSet, setSelectedIds) {
        const selectedCount = itemIds.reduce(
            (count, itemId) => count + (selectedIdSet.has(itemId) ? 1 : 0),
            0,
        )
        const allSelected = itemIds.length > 0 && selectedCount === itemIds.length
        const partiallySelected = selectedCount > 0 && !allSelected
        const isExpanded = expandedSections.has(section)

        return (
            <section className="comparison-section">
                <div className="comparison-section-heading">
                    <button
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Сховати' : 'Показати'} ${title.toLowerCase()}`}
                        className="group-expand-button"
                        onClick={() => toggleSection(section)}
                        type="button"
                    >
                        <span aria-hidden="true">›</span>
                    </button>
                    <label className="item-checkbox group-checkbox" aria-label={`Вибрати всі: ${title}`}>
                        <input
                            checked={allSelected}
                            onChange={() => setSelectedIds(allSelected ? [] : itemIds)}
                            ref={(element) => {
                                if (element) element.indeterminate = partiallySelected
                            }}
                            type="checkbox"
                        />
                        <span className="checkbox-ui" aria-hidden="true" />
                    </label>
                    <h3>{title}</h3>
                    <span className="item-count">{itemIds.length} товарів</span>
                </div>
                {isExpanded && (
                    <GroupList
                        groups={groups}
                        onSelectedItemIdsChange={setSelectedIds}
                        selectedItemIds={selectedIds}
                        showPrice={false}
                    />
                )}
            </section>
        )
    }

    return (
        <div className="dialog-backdrop" onMouseDown={onClose}>
            <section
                aria-labelledby="import-title"
                aria-modal="true"
                className={`dialog ${hasResults ? 'dialog--results' : ''}`}
                onMouseDown={(event) => event.stopPropagation()}
                role="dialog"
            >
                <div className="dialog-header">
                    <div>
                        <p className="eyebrow">Імпорт робочого простору</p>
                        <h2 id="import-title">Імпортувати дані</h2>
                    </div>
                    <button className="dialog-close" onClick={onClose} type="button" aria-label="Закрити діалог">
                        <span aria-hidden="true">×</span>
                    </button>
                </div>

                {hasComparison && (
                    <div className="comparison-summary" role="status">
                        <span>Додано: <strong>{totalAddedItems}</strong> {totalAddedItems === 1 ? 'товар' : 'товарів'}</span>
                        <span>Оновлено: <strong>{totalUpdatedItems}</strong> {totalUpdatedItems === 1 ? 'товар' : 'товарів'}</span>
                        <span>Видалено: <strong>{totalRemovedItems}</strong> {totalRemovedItems === 1 ? 'товар' : 'товарів'}</span>
                        {hasResults && (
                            <div className="comparison-selection-controls">
                                <span aria-live="polite" className="comparison-selected-count">
                                    Обрано <strong>{totalSelectedItems}</strong> / {totalComparisonItems}
                                </span>
                                <button className="select-all-button" onClick={toggleAllComparisonItems} type="button">
                                    {allComparisonItemsSelected ? 'Зняти вибір' : 'Вибрати всі'}
                                </button>
                            </div>
                        )}
                    </div>
                )}

                <form onSubmit={handleSubmit}>
                    {!hasResults && (
                        <ImportSourcePicker
                            disabled={isSubmitting}
                            file={file}
                            link={link}
                            onError={setSubmitError}
                            onFileChange={changeFile}
                            onLinkChange={changeLink}
                            onSourceTypeChange={changeSourceType}
                            sourceType={sourceType}
                        />
                    )}

                    {hasComparison && (
                        hasResults
                            ? (
                                <div className="comparison-results">
                                    {hasNewItems && renderComparisonSection('added', 'Нові товари', addedGroups, addedItemIds, selectedAddedItemIds, selectedAddedItemIdSet, setSelectedAddedItemIds)}
                                    {hasUpdatedItems && renderComparisonSection('updated', 'Оновлені товари', updatedGroups, updatedItemIds, selectedUpdatedItemIds, selectedUpdatedItemIdSet, setSelectedUpdatedItemIds)}
                                    {hasRemovedItems && renderComparisonSection('removed', 'Видалені товари', removedGroups, removedItemIds, selectedRemovedItemIds, selectedRemovedItemIdSet, setSelectedRemovedItemIds)}
                                </div>
                            )
                            : <p className="comparison-empty" role="status">Нових, оновлених або видалених товарів немає.</p>
                    )}

                    <div className="dialog-actions">
                        <button className="cancel-button" onClick={onClose} type="button">Скасувати</button>
                        {hasResults ? (
                            <>
                                <button className="cancel-button" disabled={!selectedAddedItemIds.length} onClick={() => onDownload(filterGroupsByItemIds(addedGroups, selectedAddedItemIds), comparisonResult?.comparisonId)} type="button">
                                    Експорт XML
                                </button>
                                <button className="dialog-import-button" disabled={isApplying || (!selectedAddedItemIds.length && !selectedRemovedItemIds.length && !selectedUpdatedItemIds.length)} onClick={handleApply} type="button">
                                    {isApplying ? 'Оновлення...' : 'Застосувати'}
                                </button>
                            </>
                        ) : !hasComparison ? (
                            <button
                                className="dialog-import-button"
                                disabled={(sourceType === 'file' ? !file : !link.trim()) || !workspaceId || isSubmitting}
                                type="submit"
                            >
                                {isSubmitting ? 'Імпортування...' : 'Імпортувати'}
                            </button>
                        ) : null}
                    </div>
                    {submitError && <p className="dialog-error" role="alert">{submitError}</p>}
                </form>
            </section>
        </div>
    )
}

export default ImportDialog
