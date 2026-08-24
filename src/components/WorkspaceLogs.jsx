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

function formatPrice(item) {
    if (typeof item.price !== 'number') return 'Ціна не вказана'
    return `${item.price.toLocaleString('uk-UA')} ${item.currency || 'UAH'}`
}

function getAvailabilityClassName(item) {
    if (item.available === true) return 'log-availability log-availability--available'
    if (item.available === false) return 'log-availability log-availability--missing'
    return 'log-availability'
}

function LogItemList({ items, type }) {
    if (!items.length) return null

    return (
        <div className={`log-change-list log-change-list--${type}`}>
            <h4>{type === 'added' ? 'Додані товари' : 'Видалені товари'}</h4>
            <ul>
                {items.map((item, index) => (
                    <li key={`${item.groupId}-${item.id}-${index}`}>
                        <span>{getItemName(item)}</span>
                        <small>ID: {item.id}</small>
                        <div className="log-item-meta">
                            <span>{item.groupName || 'Без групи'}</span>
                            <span className={getAvailabilityClassName(item)}>
                                {getAvailabilityText(item)}
                            </span>
                            <strong>{formatPrice(item)}</strong>
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function WorkspaceLogs({ workspaceId }) {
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
    }, [workspaceId])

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
                            <span className="log-count log-count--removed">−{log.removedCount ?? log.removed?.length ?? 0}</span>
                        </div>
                    </summary>
                    <div className="log-entry-content">
                        <LogItemList items={Array.isArray(log.added) ? log.added : []} type="added" />
                        <LogItemList items={Array.isArray(log.removed) ? log.removed : []} type="removed" />
                    </div>
                </details>
            ))}
        </div>
    )
}

export default WorkspaceLogs
