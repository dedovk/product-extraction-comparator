import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })
}

describe('product search', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('prefers an exact vendor code over a partial item ID and keeps result groups interactive', async () => {
        const groups = [
            {
                id: 'scales',
                name: 'Весовимірювальне обладнання',
                items: [{
                    id: 'offer-1',
                    name: 'Електронні ваги',
                    available: true,
                    image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
                    price: 249,
                    currency: 'UAH',
                    vendorCode: '34002',
                }],
            },
            {
                id: 'chargers',
                name: 'Зарядні пристрої',
                items: [{
                    id: 'offer-34002-extra',
                    name: 'Зарядний пристрій',
                    available: false,
                    image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
                    price: 195,
                    currency: 'UAH',
                    vendorCode: '49667',
                }],
            },
        ]

        vi.stubGlobal('fetch', vi.fn(async (url) => {
            if (url === '/api/workspaces') {
                return jsonResponse({ workspaces: [{ id: 'workspace-1', name: 'imaxi' }] })
            }
            if (url === '/api/workspaces/workspace-1') {
                return jsonResponse({ workspace: { id: 'workspace-1', name: 'imaxi', groups } })
            }
            return jsonResponse({ error: 'Unexpected request' }, 404)
        }))

        const user = userEvent.setup()
        render(<App />)

        await screen.findByText('Весовимірювальне обладнання')
        const search = await screen.findByRole('searchbox', { name: 'Пошук товарів або груп' })
        await user.type(search, '34002')

        expect(search).toHaveValue('34002')
        await waitFor(() => expect(screen.getByText('Електронні ваги')).toBeInTheDocument(), { timeout: 1500 })
        expect(screen.queryByText('Зарядний пристрій')).not.toBeInTheDocument()
        expect(screen.queryByText('Зарядні пристрої')).not.toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Сховати товари групи Весовимірювальне обладнання' }))
        expect(screen.queryByText('Електронні ваги')).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Показати товари групи Весовимірювальне обладнання' }))
        expect(screen.getByText('Електронні ваги')).toBeInTheDocument()
    })
})
