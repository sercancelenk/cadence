import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import type { Item } from '../../core/model';
import { RemovePersonButton } from './RemovePersonButton';

const item = (id: string, personId: string, archived?: boolean) => ({ id, personId, archived }) as Item;
const ITEMS = [item('a', 'p1'), item('b', 'p1', true), item('c', 'p1', true), item('d', 'p1'), item('e', 'p2')];

function setup(personId: string, onRemove = vi.fn()) {
  render(
    <ConfirmProvider>
      <RemovePersonButton person={{ id: personId, name: 'Pat' }} items={ITEMS} onRemove={onRemove} />
    </ConfirmProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  return onRemove;
}

afterEach(cleanup);

describe('RemovePersonButton', () => {
  it('asks first and states the counts, archived records included', async () => {
    const onRemove = setup('p1');
    expect(await screen.findByText('Remove Pat?')).toBeTruthy();
    expect(screen.getByText('This permanently deletes 4 records, including 2 in the Archive.')).toBeTruthy();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('omits the Archive part when nothing is archived', async () => {
    setup('p2');
    expect(await screen.findByText('This permanently deletes 1 record.')).toBeTruthy();
  });

  it('deletes nothing when the dialog is cancelled', async () => {
    const onRemove = setup('p1');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Remove Pat?')).toBeNull());
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('removes the person once confirmed', async () => {
    const onRemove = setup('p1');
    await screen.findByText('Remove Pat?');
    const buttons = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith('p1'));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('removes a person with no records straight away, without a dialog', () => {
    const onRemove = setup('nobody');
    expect(screen.queryByText(/Remove Pat\?/)).toBeNull();
    return waitFor(() => expect(onRemove).toHaveBeenCalledWith('nobody'));
  });

  it('opens one dialog on a double-click, and cancelling it deletes nothing', async () => {
    const onRemove = setup('p1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Remove Pat?')).toBeNull());
    // A queued second dialog would appear on the next animation frame.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Remove Pat?')).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });
});
