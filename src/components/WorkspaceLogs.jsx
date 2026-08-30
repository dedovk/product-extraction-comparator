import { useEffect, useState } from 'react'

function formatLogDate(value) {
    const date = new Date(value)

    if (Number.isNaN(date.getTime())) return value

    return new Intl.DateTimeFormat('uk-UA', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/Kyiv',
    }).format(date)
}

function getItemName(item) {
    return item.name || item.name_ua || `Товар ${item.id}`
}

function getAvailabilityText(item) {
    if (item.availabilityTag) return item.availabilityTag
    if (item.available === true) return 'Є в наявності'
    if (item.available === false) return 'Нема в наявності'
    return 'Статус невідомий'
}

function getPreviousAvailabilityText(item) {
    if (item.previousAvailabilityTag) return item.previousAvailabilityTag
    if (item.previousAvailable === true) return 'Є в наявності'
    if (item.previousAvailable === false) return 'Нема в наявності'
    return 'Статус невідомий'
}

function formatPrice(item) {
    if (typeof item.price !== 'number') return 'Ціна не вказана'
    return `${item.price.toLocaleString('uk-UA')} ${item.currency || 'UAH'}`
}

function getAvailabilityClassName(available) {
    if (available === true) return 'log-availability log-availability--available'
    if (available === false) return 'log-availability log-availability--missing'
    return 'log-availability'
}

function getChangeListTitle(type) {
    if (type === 'added') return 'Додані товари'
    if (type === 'updated') return 'Оновлені товари'
    return 'Видалені товари'
}

function formatVendorCode(item, type) {
    if (!item.vendorCode && !item.previousVendorCode) return ''

    if (type === 'updated' && item.previousVendorCode !== undefined && item.previousVendorCode !== item.vendorCode) {
        return `Код: ${item.previousVendorCode || '—'} → ${item.vendorCode || '—'}`
    }

    return `Код: ${item.vendorCode}`
}

function LogItemList({ items, type }) {
    if (!items.length) return null

    return (
        <div className={`log-change-list log-change-list--${type}`}>
            <h4>{getChangeListTitle(type)}</h4>
            <ul>
                {items.map((item, index) => (
                    <li key={`${type}-${item.groupId}-${item.id}-${index}`}>
                        <span>{getItemName(item)}</span>
                        <small>
                            ID: {item.id}
                            {formatVendorCode(item, type) && ` · ${formatVendorCode(item, type)}`}
                        </small>
                        <div className="log-item-meta">
                            <span>{item.groupName || 'Без групи'}</span>
                            {type === 'updated' && item.previousAvailable !== item.available ? (
                                <div className="log-availability-change">
                                    <span className={getAvailabilityClassName(item.previousAvailable)}>
                                        {getPreviousAvailabilityText(item)}
                                    </span>
                                    <span aria-hidden="true" className="log-availability-arrow">→</span>
                                    <span className={getAvailabilityClassName(item.available)}>
                                        {getAvailabilityText(item)}
                                    </span>
                                </div>
                            ) : (
                                <span className={getAvailabilityClassName(item.available)}>
                                    {getAvailabilityText(item)}
                                </span>
                            )}
                            <strong>{formatPrice(item)}</strong>
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function WorkspaceLogs({ refreshKey, workspaceId }) {
    const [logs, setLogs] = useState([])
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState('')

    useEffect(() => {
        const controller = new AbortController()

        async function loadLogs() {
            setIsLoading(true)
            setError('')

            try {
                const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/logs`, {
                    signal: controller.signal,
                })
                const data = await response.json().catch(() => ({}))

                if (!response.ok) throw new Error(data.error || 'Не вдалося завантажити історію змін')
                setLogs(Array.isArray(data.logs) ? data.logs : [])
            } catch (loadError) {
                if (loadError.name !== 'AbortError') setError(loadError.message)
            } finally {
                if (!controller.signal.aborted) setIsLoading(false)
            }
        }

        if (workspaceId) loadLogs()
        return () => controller.abort()
    }, [refreshKey, workspaceId])

    if (isLoading) return <p className="groups-message">Завантаження історії змін...</p>
    if (error) return <p className="groups-message groups-message--error">{error}</p>
    if (logs.length === 0) return <p className="groups-message">Історія змін поки порожня.</p>

    return (
        <div className="workspace-logs">
            {logs.map((log, index) => (
                <details className="log-entry" key={`${log.date}-${index}`} open={index === 0}>
                    <summary>
                        <div>
                            <strong>{formatLogDate(log.date)}</strong>
                            <span>Зміни після порівняння</span>
                        </div>
                        <div className="log-entry-counts">
                            <span className="log-count log-count--added">+{log.addedCount ?? log.added?.length ?? 0}</span>
                            <span className="log-count log-count--updated">↻{log.updatedCount ?? log.updated?.length ?? 0}</span>
                            <span className="log-count log-count--removed">−{log.removedCount ?? log.removed?.length ?? 0}</span>
                        </div>
                    </summary>
                    <div className="log-entry-content">
                        <LogItemList items={Array.isArray(log.added) ? log.added : []} type="added" />
                        <LogItemList items={Array.isArray(log.updated) ? log.updated : []} type="updated" />
                        <LogItemList items={Array.isArray(log.removed) ? log.removed : []} type="removed" />
                    </div>
                </details>
            ))}
        </div>
    )
}

export default WorkspaceLogs
