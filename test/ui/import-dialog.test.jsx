import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ImportDialog from '../../src/components/ImportDialog'

function createGroup(id, itemId, name) {
    return {
        id,
        name: `${name} group`,
        items: [{
            id: itemId,
            name,
            available: true,
            availabilityTag: 'Є в наявності',
            image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
            price: 100,
            currency: 'UAH',
        }],
    }
}

describe('ImportDialog comparison flow', () => {
    it('selects all changes, exports only added items, and applies all selected lists', async () => {
        const user = userEvent.setup()
        const added = [createGroup('added-group', 'added-1', 'Новий товар')]
        const updated = [createGroup('updated-group', 'updated-1', 'Оновлений товар')]
        const removed = [createGroup('removed-group', 'removed-1', 'Видалений товар')]
        const onCompare = vi.fn().mockResolvedValue({ comparisonId: 'comparison-1', baseRevision: 7, added, updated, removed })
        const onAdd = vi.fn().mockResolvedValue(undefined)
        const onDownload = vi.fn()

        render(
            <ImportDialog
                onAdd={onAdd}
                onClose={vi.fn()}
                onCompare={onCompare}
                onDownload={onDownload}
                workspaceId="workspace-1"
            />,
        )

        await user.type(screen.getByLabelText('Посилання'), 'https://example.com/feed.xml')
        await user.click(screen.getByRole('button', { name: 'Імпортувати' }))

        expect(await screen.findByText('Нові товари')).toBeInTheDocument()
        expect(screen.getByText('Оновлені товари')).toBeInTheDocument()
        expect(screen.getByText('Видалені товари')).toBeInTheDocument()
        const selectedCount = screen.getByText((_, element) => element.classList.contains('comparison-selected-count'))
        expect(selectedCount).toHaveTextContent('Обрано 0 / 3')

        await user.click(screen.getByRole('button', { name: 'Вибрати всі' }))
        expect(selectedCount).toHaveTextContent('Обрано 3 / 3')

        await user.click(screen.getByRole('button', { name: 'Експорт XML' }))
        expect(onDownload).toHaveBeenCalledOnce()
        expect(onDownload).toHaveBeenCalledWith(added, 'comparison-1')

        await user.click(screen.getByRole('button', { name: 'Застосувати' }))
        expect(onAdd).toHaveBeenCalledWith({
            comparisonId: 'comparison-1',
            baseRevision: 7,
            selectedItemIds: {
                added: ['added-1'],
                removed: ['removed-1'],
                updated: ['updated-1'],
            },
        })
    })

    it('keeps the source and requests a new comparison after a stale merge', async () => {
        const user = userEvent.setup()
        const added = [createGroup('added-group', 'added-1', 'Новий товар')]
        const staleError = Object.assign(new Error('Робочий простір змінився після порівняння. Виконайте порівняння повторно.'), {
            code: 'WORKSPACE_CHANGED',
        })
        const onCompare = vi.fn().mockResolvedValue({ comparisonId: 'comparison-1', baseRevision: 3, added, updated: [], removed: [] })
        const onAdd = vi.fn().mockRejectedValue(staleError)

        render(
            <ImportDialog
                onAdd={onAdd}
                onClose={vi.fn()}
                onCompare={onCompare}
                onDownload={vi.fn()}
                workspaceId="workspace-1"
            />,
        )

        const linkInput = screen.getByLabelText('Посилання')
        await user.type(linkInput, 'https://example.com/feed.xml')
        await user.click(screen.getByRole('button', { name: 'Імпортувати' }))
        await screen.findByText('Нові товари')
        await user.click(screen.getByRole('button', { name: 'Вибрати всі' }))
        await user.click(screen.getByRole('button', { name: 'Застосувати' }))

        expect(await screen.findByRole('alert')).toHaveTextContent('Робочий простір змінився після порівняння')
        expect(screen.getByLabelText('Посилання')).toHaveValue('https://example.com/feed.xml')
        expect(screen.getByRole('button', { name: 'Імпортувати' })).toBeEnabled()
        expect(screen.queryByText('Нові товари')).not.toBeInTheDocument()
    })
})
