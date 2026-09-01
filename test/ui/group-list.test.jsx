import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import GroupList from '../../src/components/GroupList'

function createItem(overrides = {}) {
    return {
        id: 'item-1',
        name: 'Тестовий товар',
        name_ua: '',
        available: true,
        availabilityTag: 'Є в наявності',
        image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
        price: 125,
        currency: 'UAH',
        vendorCode: '34002',
        ...overrides,
    }
}

describe('GroupList', () => {
    it('lazy-loads product images with stable dimensions', () => {
        render(
            <GroupList
                expandAllGroups
                groups={[{ id: 'group-1', name: 'Мультиметри', items: [createItem()] }]}
                onSelectedItemIdsChange={vi.fn()}
                selectedItemIds={[]}
            />,
        )

        const image = screen.getByRole('img', { name: 'Тестовий товар' })

        expect(image).toHaveAttribute('loading', 'lazy')
        expect(image).toHaveAttribute('decoding', 'async')
        expect(image).toHaveAttribute('width', '42')
        expect(image).toHaveAttribute('height', '42')
        expect(image).toHaveAttribute('src', createItem().image)
    })

    it('renders a stable placeholder instead of an image with an empty source', () => {
        const { container } = render(
            <GroupList
                expandAllGroups
                groups={[{ id: 'group-1', name: 'Мультиметри', items: [createItem({ image: '' })] }]}
                onSelectedItemIdsChange={vi.fn()}
                selectedItemIds={[]}
            />,
        )

        expect(screen.queryByRole('img')).not.toBeInTheDocument()
        expect(container.querySelector('.item-image--placeholder')).toBeInTheDocument()
    })

    it('allows a search-expanded group to be collapsed and expanded again', async () => {
        const user = userEvent.setup()
        render(
            <GroupList
                expandAllGroups
                groups={[{ id: 'group-1', name: 'Мультиметри', items: [createItem()] }]}
                onSelectedItemIdsChange={vi.fn()}
                selectedItemIds={[]}
            />,
        )

        expect(screen.getByText('Тестовий товар')).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Сховати товари групи Мультиметри' }))
        expect(screen.queryByText('Тестовий товар')).not.toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Показати товари групи Мультиметри' }))
        expect(screen.getByText('Тестовий товар')).toBeInTheDocument()
    })

    it('shows the supplier code as digits only and marks a manual availability override', () => {
        render(
            <GroupList
                expandAllGroups
                groups={[{
                    id: 'group-1',
                    name: 'Мультиметри',
                    items: [createItem({
                        manualAvailable: false,
                        available: false,
                        availabilityTag: 'Нема в наявності',
                    })],
                }]}
                onSelectedItemIdsChange={vi.fn()}
                selectedItemIds={[]}
            />,
        )

        expect(screen.getByText('34002')).toBeInTheDocument()
        expect(screen.queryByText(/Код:/i)).not.toBeInTheDocument()
        expect(screen.getByText('Змінено вручну')).toBeInTheDocument()
        expect(screen.getByText('Нема в наявності')).toBeInTheDocument()
    })

    it('reports the selected product count and selects every visible item', async () => {
        const user = userEvent.setup()
        const onSelectedItemIdsChange = vi.fn()
        render(
            <GroupList
                groups={[{
                    id: 'group-1',
                    name: 'Група',
                    items: [createItem(), createItem({ id: 'item-2', name: 'Другий товар' })],
                }]}
                onSelectedItemIdsChange={onSelectedItemIdsChange}
                selectedItemIds={[]}
                showSelectAll
                showSelectionCount
            />,
        )

        expect(screen.getByRole('button', { name: 'Переглянути вибрані товари: 0' })).toBeDisabled()
        await user.click(screen.getByRole('button', { name: 'Вибрати все' }))
        expect(onSelectedItemIdsChange).toHaveBeenCalledWith(['item-1', 'item-2'])
    })

    it('normalizes selected IDs and preserves hidden selections when clearing visible items', async () => {
        const user = userEvent.setup()
        const onSelectedItemIdsChange = vi.fn()
        render(
            <GroupList
                expandAllGroups
                groups={[{
                    id: 'group-1',
                    name: 'Група',
                    items: [createItem({ id: '1' })],
                }]}
                onSelectedItemIdsChange={onSelectedItemIdsChange}
                selectedItemIds={['hidden-item', 1]}
                showSelectAll
                showSelectionCount
            />,
        )

        expect(screen.getByRole('checkbox', { name: 'Вибрати Тестовий товар' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'Зняти вибір з усіх' })).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Зняти вибір з усіх' }))
        expect(onSelectedItemIdsChange).toHaveBeenCalledWith(['hidden-item'])
    })

    it('marks a group checkbox as partially selected', () => {
        render(
            <GroupList
                groups={[{
                    id: 'group-1',
                    name: 'Група',
                    items: [createItem(), createItem({ id: 'item-2', name: 'Другий товар' })],
                }]}
                onSelectedItemIdsChange={vi.fn()}
                selectedItemIds={['item-1']}
            />,
        )

        expect(screen.getByRole('checkbox', { name: 'Вибрати всі товари групи Група' })).toBePartiallyChecked()
    })
})
