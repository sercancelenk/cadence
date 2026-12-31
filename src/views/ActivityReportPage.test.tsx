import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../model';

const store = { data: emptyData() as AppData };
vi.mock('../AppDataContext', () => ({ useAppData: () => ({ data: store.data }) }));
import { ActivityReportPage } from './ActivityReportPage';

afterEach(cleanup);

it('shows finished work that was archived, marked, and links to it', () => {
  const now = new Date().toISOString();
  const row = { groupId: 'g', createdAt: '2020-01-01T00:00:00.000Z', updatedAt: now, status: 'done', done: true, doneAt: now };
  store.data = {
    ...emptyData(),
    todoGroups: [{ id: 'g', name: 'Work', sortOrder: 0, createdAt: now }],
    todoItems: [{ ...row, id: 'a', title: 'Shelved', archived: true, archivedAt: now }, { ...row, id: 'b', title: 'Plain' }],
  } as unknown as AppData;
  render(<MemoryRouter><ActivityReportPage /></MemoryRouter>);
  const shelved = screen.getByRole('link', { name: /Shelved/ });
  expect(within(shelved).getByText('Archived')).toBeTruthy();
  expect(shelved.getAttribute('href')).toContain('focus=a');
  expect(within(screen.getByRole('link', { name: /Plain/ })).queryByText('Archived')).toBeNull();
});
