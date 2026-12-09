import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import App from './App';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));

it('reports a healthy API after a connection check', async () => {
  api.get.mockResolvedValue({ data: { status: 'ok' } });
  render(<MemoryRouter><App /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Check API' }));
  expect(await screen.findByText('API is healthy.')).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith('/api/health');
});
