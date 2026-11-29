// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import Settings, { EMOJIS } from './Settings';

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

afterEach(() => {
  cleanup();
  useAuth.setState({ user: null });
});

describe('Settings → avatar picker', () => {
  it('includes the bird emojis (🐦, 🐦‍⬛, 🦅, 🦉) within the backend length limit', () => {
    for (const bird of ['🐦', '🐦‍⬛', '🦅', '🦉']) {
      expect(EMOJIS).toContain(bird);
    }
    for (const emoji of EMOJIS) {
      expect(emoji.length).toBeGreaterThanOrEqual(1);
      expect(emoji.length).toBeLessThanOrEqual(8);
    }
  });

  it('renders all bird avatar buttons and saves 🐦‍⬛ to /api/settings/profile', async () => {
    render(<Settings />);

    for (const bird of ['🐦', '🦅', '🦉']) {
      expect(await screen.findByRole('button', { name: bird })).toBeDefined();
    }
    const blackBirdBtn = await screen.findByRole('button', { name: '🐦‍⬛' });
    fireEvent.click(blackBirdBtn);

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
