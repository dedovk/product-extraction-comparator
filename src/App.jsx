import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import GroupList from './components/GroupList'
import ImportDialog from './components/ImportDialog'
import ProductFilters from './components/ProductFilters'
import TabDialog from './components/TabDialog'
import WorkspaceLogs from './components/WorkspaceLogs'
import { createDefaultProductFilters, getActiveProductFilterCount } from './productFilters'
import { normalizeItem } from '../shared/itemNormalizer'

function normalizeSearchText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function updateItemInGroups(groups, itemId, updates) {
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => (
      String(item.id) === String(itemId) ? { ...item, ...updates } : item
    )),
  }))
}

function ProductSearch({ onSearchChange }) {
  const [inputValue, setInputValue] = useState('')
  const deferredInputValue = useDeferredValue(inputValue)

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      onSearchChange(deferredInputValue)
    }, 200)

    return () => window.clearTimeout(timeoutId)
  }, [deferredInputValue, onSearchChange])

  function clearSearch() {
    setInputValue('')
    onSearchChange('')
  }

  return (
    <label className="product-search">
      <span aria-hidden="true">⌕</span>
      <input
        aria-label="Пошук товарів або груп"
        onChange={(event) => setInputValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') clearSearch()
        }}
        placeholder="Назва товару, групи, ID або код"
        type="search"
        value={inputValue}
      />
      {inputValue && <button aria-label="Очистити пошук" onClick={clearSearch} type="button">×</button>}
    </label>
  )
}

function App() {
  const [tabs, setTabs] = useState([])
  const [activeTab, setActiveTab] = useState()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false)
  const [logsRevision, setLogsRevision] = useState(0)
  const [groups, setGroups] = useState([])
  const [selectedItemIds, setSelectedItemIds] = useState([])
  const [isLoadingWorkspaces, setIsLoadingWorkspaces] = useState(true)
  const [isLoadingGroups, setIsLoadingGroups] = useState(true)
  const [workspaceError, setWorkspaceError] = useState('')
  const [groupsError, setGroupsError] = useState('')
  const [availabilityError, setAvailabilityError] = useState('')
  const [pendingAvailabilityItemIds, setPendingAvailabilityItemIds] = useState(() => new Set())
  const [isExporting, setIsExporting] = useState(false)
  const [productFilters, setProductFilters] = useState(createDefaultProductFilters)
  const [deletingTabId, setDeletingTabId] = useState()
  const [workspaceView, setWorkspaceView] = useState('items')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResetVersion, setSearchResetVersion] = useState(0)
  const activeTabRef = useRef(activeTab)

  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  const normalizedSearchQuery = normalizeSearchText(searchQuery)
  const visibleGroups = useMemo(() => {
    const filteredGroups = groups.map((group) => {
      if (productFilters.groupIds.length > 0 && !productFilters.groupIds.includes(group.id)) {
        return { ...group, items: [] }
      }

      const minPrice = productFilters.minPrice === '' ? null : Number(productFilters.minPrice)
      const maxPrice = productFilters.maxPrice === '' ? null : Number(productFilters.maxPrice)
      const items = group.items.filter((item) => {
        if (productFilters.availability === 'available' && item.available !== true) return false
        if (productFilters.availability === 'missing' && item.available !== false) return false
        if (productFilters.onlyNew && item.isNew !== true) return false
        if (minPrice !== null && (typeof item.price !== 'number' || item.price < minPrice)) return false
        if (maxPrice !== null && (typeof item.price !== 'number' || item.price > maxPrice)) return false
        return true
      })
      return { ...group, items }
    })

    if (!normalizedSearchQuery) {
      return filteredGroups.filter((group) => group.items.length > 0)
    }

    const hasExactIdentifierMatch = filteredGroups.some((group) => group.items.some((item) => (
      [item.id, item.vendorCode]
        .some((value) => normalizeSearchText(value) === normalizedSearchQuery)
    )))

    return filteredGroups.map((group) => {
      const { items } = group

      const groupMatches = normalizeSearchText(group.name).includes(normalizedSearchQuery)
      if (groupMatches && !hasExactIdentifierMatch) return group

      return {
        ...group,
        items: items.filter((item) => {
          const identifierMatchesExactly = [item.id, item.vendorCode]
            .some((value) => normalizeSearchText(value) === normalizedSearchQuery)

          if (hasExactIdentifierMatch) return identifierMatchesExactly

          return [item.id, item.name, item.name_ua, item.vendorCode]
            .some((value) => normalizeSearchText(value).includes(normalizedSearchQuery))
        }),
      }
    })
      .filter((group) => group.items.length > 0)
  }, [groups, normalizedSearchQuery, productFilters])
  const activeProductFilterCount = getActiveProductFilterCount(productFilters)
  const selectedGroups = useMemo(() => {
    const selectedIds = new Set(selectedItemIds)
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => selectedIds.has(item.id)),
      }))
      .filter((group) => group.items.length > 0)
  }, [groups, selectedItemIds])

  function clearProductSearch() {
    setSearchQuery('')
    setSearchResetVersion((version) => version + 1)
  }

  useEffect(() => {
    async function loadWorkspaces() {
      try {
        const response = await fetch('/api/workspaces')
        if (!response.ok) throw new Error('Не вдалося завантажити робочі простори')

        const data = await response.json()
        setTabs(data.workspaces)
        setActiveTab(data.workspaces[0]?.id)
      } catch (error) {
        setWorkspaceError(error.message)
      } finally {
        setIsLoadingWorkspaces(false)
      }
    }

    loadWorkspaces()
  }, [])

  useEffect(() => {
    if (!activeTab) {
      setGroups([])
      setSelectedItemIds([])
      setAvailabilityError('')
      setPendingAvailabilityItemIds(new Set())
      setIsLoadingGroups(false)
      return
    }

    const controller = new AbortController()

    async function loadWorkspaceGroups() {
      setIsLoadingGroups(true)
      setGroupsError('')
      setAvailabilityError('')
      setPendingAvailabilityItemIds(new Set())
      setGroups([])
      setSelectedItemIds([])

      try {
        const response = await fetch(`/api/workspaces/${encodeURIComponent(activeTab)}`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('Не вдалося завантажити групи робочого простору')

        const data = await response.json()
        setGroups(data.workspace.groups)
      } catch (error) {
        if (error.name === 'AbortError') return
        setGroups([])
        setGroupsError(error.message)
      } finally {
        if (!controller.signal.aborted) setIsLoadingGroups(false)
      }
    }

    loadWorkspaceGroups()

    return () => controller.abort()
  }, [activeTab])

  function addTab() {
    setIsDialogOpen(true)
  }

  async function createTab(name, source) {
    const isFileImport = source?.type === 'file'
    const response = await fetch(
      isFileImport
        ? `/api/workspaces/import-file?name=${encodeURIComponent(name)}`
        : '/api/groups/import',
      isFileImport
        ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/xml',
            'X-File-Name': encodeURIComponent(source.file.name),
          },
          body: source.file,
        }
        : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, link: source?.link || '' }),
        },
    )

    const responseText = await response.text()
    let data

    try {
      data = JSON.parse(responseText)
    } catch {
      throw new Error('API імпорту недоступне. Запустіть проєкт командою npm run dev.')
    }

    if (!response.ok) {
      throw new Error(data.error || 'Не вдалося імпортувати групу')
    }

    const newWorkspace = data.workspace
    setTabs((currentTabs) => [...currentTabs, newWorkspace])
    setActiveTab(newWorkspace.id)
    setSearchQuery('')
    setProductFilters(createDefaultProductFilters())
    setWorkspaceView('items')
    setGroups(newWorkspace.groups)
    setIsDialogOpen(false)
  }

  async function compareWorkspace(source, workspaceId) {
    const isFileImport = source?.type === 'file'
    const response = await fetch(
      isFileImport
        ? `/api/workspaces/compare-file?workspaceId=${encodeURIComponent(workspaceId)}`
        : '/api/workspaces/compare',
      isFileImport
        ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/xml',
            'X-File-Name': encodeURIComponent(source.file.name),
          },
          body: source.file,
        }
        : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ link: source?.link || '', workspaceId }),
        },
    )

    const responseText = await response.text()
    let data

    try {
      data = JSON.parse(responseText)
    } catch {
      throw new Error('API порівняння недоступне. Запустіть проєкт командою npm run dev.')
    }

    if (!response.ok) {
      throw new Error(data.error || 'Не вдалося порівняти товари робочого простору')
    }

    return data
  }

  async function updateWorkspace(groupsToAdd = [], groupsToRemove = [], groupsToUpdate = []) {
    const workspaceId = activeTab
    const normalizeGroups = (groups) => groups
      .map((group) => ({
        id: group.id,
        name: group.name,
        items: group.items.filter((item) => item.id),
      }))
      .filter((group) => group.id && group.items.length > 0)
    const itemsToAdd = normalizeGroups(groupsToAdd)
    const itemsToRemove = normalizeGroups(groupsToRemove)
    const itemsToUpdate = normalizeGroups(groupsToUpdate)

    if (!workspaceId || (itemsToAdd.length === 0 && itemsToRemove.length === 0 && itemsToUpdate.length === 0)) {
      throw new Error('Виберіть хоча б один товар')
    }

    const response = await fetch('/api/workspaces/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, itemsToAdd, itemsToRemove, itemsToUpdate }),
    })

    const responseData = await response.json()
    if (!response.ok) throw new Error(responseData.error || 'Не вдалося оновити робочий простір')

    setGroups(responseData.workspace.groups)
    setSelectedItemIds([])
    setLogsRevision((currentRevision) => currentRevision + 1)
    setIsImportDialogOpen(false)
  }

  async function downloadWorkspaceItems(groupsToDownload) {
    const workspaceId = activeTab
    const workspaceName = tabs.find((tab) => tab.id === activeTab)?.name

    if (!workspaceId) {
      throw new Error('Workspace not found')
    }

    const exportGroups = groupsToDownload
      .map((group) => ({
        id: group.id,
        name: group.name,
        items: (group.items || [])
          .filter((item) => item.id)
          .map((item) => ({
            id: item.id,
            xml: item.xml || '',
          })),
      }))
      .filter((group) => group.items.length > 0)
    const itemIds = exportGroups.flatMap((group) => group.items.map((item) => item.id))

    if (itemIds.length === 0) {
      throw new Error('No items selected for export')
    }

    setIsExporting(true)
    try {
      const response = await fetch('/api/workspaces/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, itemIds, groups: exportGroups }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Не вдалося завантажити товари робочого простору')
      }

      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${workspaceName || 'workspace'}.xml`
      link.click()
      URL.revokeObjectURL(url)
    } finally {
      setIsExporting(false)
    }
  }

  async function updateItemAvailability(itemId, isAvailable) {
    const workspaceId = activeTab
    const previousItem = groups
      .flatMap((group) => group.items)
      .find((item) => String(item.id) === String(itemId))

    if (!workspaceId || !itemId || !previousItem) {
      setAvailabilityError('Не вдалося знайти товар або робочий простір')
      return
    }

    if (previousItem.available === isAvailable) return

    const optimisticItem = normalizeItem({
      ...previousItem,
      manualAvailable: isAvailable,
    }, { isNew: previousItem.isNew === true })

    setAvailabilityError('')
    setGroups((currentGroups) => updateItemInGroups(currentGroups, itemId, optimisticItem))
    setPendingAvailabilityItemIds((currentIds) => new Set(currentIds).add(String(itemId)))

    try {
      const response = await fetch('/api/items/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, id: itemId, isAvailable }),
      })
      const responseData = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(responseData.error || 'Не вдалося оновити наявність товару')
      }

      if (activeTabRef.current === workspaceId && responseData.item) {
        setGroups((currentGroups) => updateItemInGroups(currentGroups, itemId, responseData.item))
      }
    } catch (error) {
      if (activeTabRef.current === workspaceId) {
        setGroups((currentGroups) => updateItemInGroups(currentGroups, itemId, {
          available: previousItem.available,
          availabilityTag: previousItem.availabilityTag,
          sourceAvailable: previousItem.sourceAvailable,
          manualAvailable: previousItem.manualAvailable,
          xml: previousItem.xml,
        }))
        setAvailabilityError(error.message || 'Не вдалося оновити наявність товару')
      }
    } finally {
      setPendingAvailabilityItemIds((currentIds) => {
        const nextIds = new Set(currentIds)
        nextIds.delete(String(itemId))
        return nextIds
      })
    }
  }

  async function removeTab(tabIdToRemove) {
    const tabToRemove = tabs.find((tab) => tab.id === tabIdToRemove)
    if (!tabToRemove || deletingTabId) return

    const shouldDelete = window.confirm(
      `Видалити робочий простір “${tabToRemove.name}”? JSON та XML файли буде остаточно видалено з DataBase.`,
    )
    if (!shouldDelete) return

    setDeletingTabId(tabIdToRemove)
    setWorkspaceError('')

    try {
      const response = await fetch(`/api/workspaces/${encodeURIComponent(tabIdToRemove)}`, {
        method: 'DELETE',
      })
      const responseData = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(responseData.error || 'Не вдалося видалити робочий простір')
      }

      setTabs((currentTabs) => {
        const removedIndex = currentTabs.findIndex((tab) => tab.id === tabIdToRemove)
        const nextTabs = currentTabs.filter((tab) => tab.id !== tabIdToRemove)

        if (activeTab === tabIdToRemove) {
          setActiveTab(nextTabs[Math.min(removedIndex, nextTabs.length - 1)]?.id)
          setSearchQuery('')
          setProductFilters(createDefaultProductFilters())
        }

        return nextTabs
      })
    } catch (error) {
      setWorkspaceError(error.message)
    } finally {
      setDeletingTabId(undefined)
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Головна сторінка CRM">
          <span className="brand-mark">C</span>
          <span>Робочий простір CRM</span>
        </a>

        <nav className="tab-bar" aria-label="Розділи робочого простору">
          {tabs.map((tab) => (
            <div
              className={`tab ${activeTab === tab.id ? 'tab--active' : ''}`}
              key={tab.id}
            >
              <button className="tab-select" onClick={() => { setActiveTab(tab.id); setWorkspaceView('items'); setSearchQuery(''); setProductFilters(createDefaultProductFilters()) }} type="button">
                {tab.name}
              </button>
              <button
                aria-label={`Закрити ${tab.name}`}
                className="tab-close"
                disabled={deletingTabId === tab.id}
                onClick={() => removeTab(tab.id)}
                type="button"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          ))}
          <button className="add-tab" onClick={addTab} type="button" aria-label="Додати нову вкладку">
            <span aria-hidden="true">+</span>
          </button>
        </nav>

        <button className="import-button" onClick={() => setIsImportDialogOpen(true)} type="button">
          <span className="import-icon" aria-hidden="true">↑</span>
          Імпорт
        </button>
        <button
          className="export-xml-button"
          disabled={!selectedGroups.length || isExporting || pendingAvailabilityItemIds.size > 0}
          onClick={() => downloadWorkspaceItems(selectedGroups)}
          type="button"
          title={pendingAvailabilityItemIds.size > 0 ? 'Зачекайте, поки зміни наявності збережуться' : isExporting ? 'Експорт в процесі...' : ''}
        >
          <span className="import-icon" aria-hidden="true">{isExporting ? '⏳' : '↓'}</span>
          {isExporting ? 'Експорт...' : 'Експорт XML'}
        </button>
      </header>

      <section className="workspace" aria-labelledby="workspace-title">
        <div className="workspace-heading">
          <div>
            <p className="eyebrow">Робочий простір / {tabs.find((tab) => tab.id === activeTab)?.name || 'Огляд'}</p>
            <h1 id="workspace-title">Ваш робочий простір</h1>
          </div>
          {workspaceView === 'items' && <div className="workspace-tools">
            <ProductSearch
              key={`${activeTab}-${searchResetVersion}`}
              onSearchChange={setSearchQuery}
            />
            <ProductFilters filters={productFilters} groups={groups} onApply={setProductFilters} />
          </div>}
        </div>

        {workspaceView === 'items' && activeProductFilterCount > 0 && (
          <div className="active-filter-chips" aria-label="Активні фільтри">
            {productFilters.availability !== 'all' && (
              <button onClick={() => setProductFilters((filters) => ({ ...filters, availability: 'all' }))} type="button">
                {productFilters.availability === 'available' ? 'Є в наявності' : 'Немає в наявності'} <span>×</span>
              </button>
            )}
            {productFilters.onlyNew && (
              <button onClick={() => setProductFilters((filters) => ({ ...filters, onlyNew: false }))} type="button">
                Тільки нові <span>×</span>
              </button>
            )}
            {(productFilters.minPrice !== '' || productFilters.maxPrice !== '') && (
              <button onClick={() => setProductFilters((filters) => ({ ...filters, minPrice: '', maxPrice: '' }))} type="button">
                Ціна: {productFilters.minPrice || '0'}–{productFilters.maxPrice || '∞'} UAH <span>×</span>
              </button>
            )}
            {productFilters.groupIds.length > 0 && (
              <button onClick={() => setProductFilters((filters) => ({ ...filters, groupIds: [] }))} type="button">
                Групи: {productFilters.groupIds.length} <span>×</span>
              </button>
            )}
            <button className="active-filter-reset" onClick={() => setProductFilters(createDefaultProductFilters())} type="button">
              Скинути всі
            </button>
          </div>
        )}

        {activeTab && <nav className="workspace-view-tabs" aria-label="Вміст робочого простору">
          <button
            className={workspaceView === 'items' ? 'workspace-view-tab workspace-view-tab--active' : 'workspace-view-tab'}
            onClick={() => setWorkspaceView('items')}
            type="button"
          >
            Товари
          </button>
          <button
            aria-label={`Обрані товари: ${selectedItemIds.length}`}
            className={workspaceView === 'selected' ? 'workspace-view-tab workspace-view-tab--active' : 'workspace-view-tab'}
            onClick={() => setWorkspaceView('selected')}
            type="button"
          >
            Обрані <span className="workspace-view-count">{selectedItemIds.length}</span>
          </button>
          <button
            className={workspaceView === 'logs' ? 'workspace-view-tab workspace-view-tab--active' : 'workspace-view-tab'}
            onClick={() => setWorkspaceView('logs')}
            type="button"
          >
            Історія змін
          </button>
        </nav>}

        {workspaceView === 'items' && (isLoadingWorkspaces || isLoadingGroups) && <p className="groups-message">Завантаження робочого простору...</p>}
        {workspaceView === 'items' && workspaceError && <p className="groups-message groups-message--error">{workspaceError}</p>}
        {workspaceView === 'items' && groupsError && <p className="groups-message groups-message--error">{groupsError}</p>}
        {workspaceView === 'items' && availabilityError && <p className="availability-update-error" role="alert">{availabilityError}</p>}
        {workspaceView === 'items' && !isLoadingWorkspaces && !isLoadingGroups && !workspaceError && !groupsError && visibleGroups.length === 0 && (
          <div className="groups-message">
            <p>{normalizedSearchQuery ? `За запитом “${searchQuery.trim()}” товарів або груп не знайдено.` : 'За вибраними фільтрами товарів не знайдено.'}</p>
            {normalizedSearchQuery && <button className="select-all-button" onClick={clearProductSearch} type="button">Очистити пошук</button>}
            {activeProductFilterCount > 0 && <button className="select-all-button" onClick={() => setProductFilters(createDefaultProductFilters())} type="button">Скинути фільтри</button>}
          </div>
        )}
        {workspaceView === 'items' && !isLoadingWorkspaces && !isLoadingGroups && !workspaceError && !groupsError && visibleGroups.length > 0 && (
          <GroupList
            expandAllGroups={Boolean(normalizedSearchQuery)}
            groups={visibleGroups}
            key={`items-${activeTab}-${Boolean(normalizedSearchQuery)}`}
            onAvailabilityChange={updateItemAvailability}
            onSelectedItemIdsChange={setSelectedItemIds}
            onShowSelected={() => setWorkspaceView('selected')}
            pendingAvailabilityItemIds={pendingAvailabilityItemIds}
            selectedItemIds={selectedItemIds}
            showSelectAll
            showSelectionCount
          />
        )}
        {workspaceView === 'selected' && (isLoadingWorkspaces || isLoadingGroups) && <p className="groups-message">Завантаження вибраних товарів...</p>}
        {workspaceView === 'selected' && workspaceError && <p className="groups-message groups-message--error">{workspaceError}</p>}
        {workspaceView === 'selected' && groupsError && <p className="groups-message groups-message--error">{groupsError}</p>}
        {workspaceView === 'selected' && availabilityError && <p className="availability-update-error" role="alert">{availabilityError}</p>}
        {workspaceView === 'selected' && !isLoadingWorkspaces && !isLoadingGroups && !workspaceError && !groupsError && selectedGroups.length === 0 && (
          <div className="groups-message selected-items-empty">
            <p>Ви ще не вибрали жодного товару.</p>
            <button className="select-all-button" onClick={() => setWorkspaceView('items')} type="button">Перейти до товарів</button>
          </div>
        )}
        {workspaceView === 'selected' && !isLoadingWorkspaces && !isLoadingGroups && !workspaceError && !groupsError && selectedGroups.length > 0 && (
          <GroupList
            groups={selectedGroups}
            onAvailabilityChange={updateItemAvailability}
            onSelectedItemIdsChange={setSelectedItemIds}
            pendingAvailabilityItemIds={pendingAvailabilityItemIds}
            selectedItemIds={selectedItemIds}
            showSelectAll
          />
        )}
        {workspaceView === 'logs' && activeTab && (
          <WorkspaceLogs key={activeTab} refreshKey={logsRevision} workspaceId={activeTab} />
        )}
      </section>

      {isDialogOpen && <TabDialog onClose={() => setIsDialogOpen(false)} onCreate={createTab} />}
      {isImportDialogOpen && (
        <ImportDialog
          onClose={() => setIsImportDialogOpen(false)}
          onAdd={updateWorkspace}
          onCompare={compareWorkspace}
          onDownload={downloadWorkspaceItems}
          workspaceId={activeTab}
        />
      )}
    </main>
  )
}

export default App
