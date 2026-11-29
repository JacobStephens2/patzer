// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { patch, refresh } = vi.hoisted(() => ({
  patch: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('../api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch, del: vi.fn() },
}));

import i18n from '../i18n';
import { useAuth } from '../state/auth';
import Settings, { AVATARS } from './Settings';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.clearAllMocks();
  patch.mockResolvedValue({ ok: true });
  refresh.mockResolvedValue(undefined);
  useAuth.setState({
    loading: false,
    setupRequired: false,
    refresh,
    user: {
      id: 1,
      username: 'raven',
      role: 'user',
      created_at: '2026-11-29 12:00:00',
      profile: {
        user_id: 1,
        display_name: 'Raven',
        avatar_emoji: '♟',
        language: 'en',
        audience: 'intermediate',
        chesscom_username: null,
        lichess_username: null,
        coach_behavior: 'on_demand',
        tts_enabled: 0,
        tts_voice: null,
        tts_rate: 1,
        tts_pitch: 1,
        board_theme: 'wood',
        piece_set: 'cburnett',
        site_theme: 'auto',
        blunder_warning: 1,
        sound_enabled: 1,
        sound_set: 'classic',
        move_sound_set: 'classic',
        kid_piece_emotions: 0,
      },
    },
  });
});

afterEach(async () => {
  cleanup();
  useAuth.setState({ user: null });
  await i18n.changeLanguage('en');
});

describe('Settings → avatars and tooltips', () => {
  it('includes the bird emojis within backend length limits and renders localized role="tooltip" and aria-label in English and German', async () => {
    for (const bird of ['🐦', '🐦‍⬛', '🦅', '🦉']) {
      expect(AVATARS.some((a) => a.emoji === bird)).toBe(true);
    }
    for (const { emoji } of AVATARS) {
      expect(emoji.length).toBeGreaterThanOrEqual(1);
      expect(emoji.length).toBeLessThanOrEqual(8);
    }

    render(<Settings />);

    for (const { key, emoji } of AVATARS) {
      const label = i18n.t(`settings.avatars.${key}`);
      const btn = await screen.findByRole('button', { name: label });
      expect(within(btn).getByRole('tooltip', { hidden: true }).textContent).toBe(label);
      expect(btn.textContent).toContain(emoji);
    }

    expect(within(screen.getByRole('button', { name: 'Black bird' })).getByRole('tooltip', { hidden: true }).textContent).toBe('Black bird');
    expect(within(screen.getByRole('button', { name: 'Eagle' })).getByRole('tooltip', { hidden: true }).textContent).toBe('Eagle');

    cleanup();
    await i18n.changeLanguage('de');
    render(<Settings />);

    const foxDe = await screen.findByRole('button', { name: 'Fuchs' });
    expect(within(foxDe).getByRole('tooltip', { hidden: true }).textContent).toBe('Fuchs');
    expect(within(screen.getByRole('button', { name: 'Amsel' })).getByRole('tooltip', { hidden: true }).textContent).toBe('Amsel');
    expect(within(screen.getByRole('button', { name: 'Adler' })).getByRole('tooltip', { hidden: true }).textContent).toBe('Adler');
  });

  it('shows the hovered avatar name immediately inline, restores selected on leave, and saves 🐦‍⬛ to /api/settings/profile', async () => {
    render(<Settings />);

    await screen.findByRole('button', { name: 'Fox' });
    expect(screen.getByText('· Pawn')).toBeDefined();

    const blackBirdBtn = screen.getByRole('button', { name: 'Black bird' });
    fireEvent.mouseEnter(blackBirdBtn);
    expect(screen.getByText('· Black bird')).toBeDefined();

    fireEvent.mouseLeave(blackBirdBtn);
    expect(screen.getByText('· Pawn')).toBeDefined();

    fireEvent.click(blackBirdBtn);
    const preview = screen.getAllByTitle('Black bird').find((el) => el.tagName === 'DIV');
    expect(preview?.textContent).toBe('🐦‍⬛');

    const saveBtn = screen.getByRole('button', { name: i18n.t('common.save') });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(patch).toHaveBeenCalledWith(
        '/api/settings/profile',
        expect.objectContaining({ avatar_emoji: '🐦‍⬛' }),
      );
    });
  });
});
