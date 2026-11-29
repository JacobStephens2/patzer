// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { patch, refresh } = vi.hoisted(() => ({
  patch: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('../api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch, del: vi.fn() },
}));

import i18n from '../i18n';
import { LANGUAGES } from '../lib/languages';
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
        think_longer_duration_ms: 2_500,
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

it('shows the saved Think longer duration and saves the shorter option', async () => {
  render(<Settings />);

  const duration = await screen.findByRole('combobox', { name: 'Think longer duration' });
  expect(duration).toHaveProperty('value', '2500');
  expect(within(duration).getByRole('option', { name: '1.2 seconds' })).toBeDefined();
  expect(within(duration).getByRole('option', { name: '2.5 seconds' })).toBeDefined();
  expect(within(duration).getAllByRole('option')).toHaveLength(2);
  fireEvent.change(duration, { target: { value: '1200' } });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));

  await waitFor(() => {
    expect(patch).toHaveBeenCalledWith(
      '/api/settings/profile',
      expect.objectContaining({ think_longer_duration_ms: 1_200 }),
    );
  });
});

const FOX_BY_LANG = {
  en: 'Fox',
  bg: 'Лисица',
  es: 'Zorro',
  de: 'Fuchs',
  ru: 'Лиса',
  fr: 'Renard',
  uk: 'Лисиця',
} as const;

const BLACK_BIRD_BY_LANG = {
  en: 'Black bird',
  bg: 'Черна птица',
  es: 'Pájaro negro',
  de: 'Amsel',
  ru: 'Чёрная птица',
  fr: 'Oiseau noir',
  uk: 'Чорний птах',
} as const;

describe('Settings → avatars and tooltips', () => {
  it('includes the bird emojis within backend length limits and renders localized role="tooltip" and aria-label across all 7 languages', async () => {
    for (const bird of ['🐦', '🐦‍⬛', '🦅', '🦉']) {
      expect(AVATARS.some((a) => a.emoji === bird)).toBe(true);
    }
    for (const { emoji } of AVATARS) {
      expect(emoji.length).toBeGreaterThanOrEqual(1);
      expect(emoji.length).toBeLessThanOrEqual(8);
    }

    for (const { code } of LANGUAGES) {
      await act(async () => {
        await i18n.changeLanguage(code);
      });
      render(<Settings />);

      for (const { key, emoji } of AVATARS) {
        const label = i18n.t(`settings.avatars.${key}`);
        const btn = await screen.findByRole('button', { name: label });
        expect(within(btn).getByRole('tooltip', { hidden: true }).textContent).toBe(label);
        expect(btn.textContent).toContain(emoji);
      }

      const expectedFox = FOX_BY_LANG[code];
      const foxBtn = screen.getByRole('button', { name: expectedFox });
      expect(within(foxBtn).getByRole('tooltip', { hidden: true }).textContent).toBe(expectedFox);

      const expectedBlackBird = BLACK_BIRD_BY_LANG[code];
      const blackBirdBtn = screen.getByRole('button', { name: expectedBlackBird });
      expect(within(blackBirdBtn).getByRole('tooltip', { hidden: true }).textContent).toBe(expectedBlackBird);

      cleanup();
    }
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
      expect(patch.mock.calls[0]?.[1]?.think_longer_duration_ms).toBeUndefined();
    });
  });

  it('updates hover tooltips and inline labels when saving a new Language in Settings', async () => {
    render(<Settings />);

    await screen.findByRole('button', { name: 'Fox' });
    const langSelect = screen.getByDisplayValue('English');
    fireEvent.change(langSelect, { target: { value: 'es' } });

    const saveBtn = screen.getByRole('button', { name: i18n.t('common.save') });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(patch).toHaveBeenCalledWith(
        '/api/settings/profile',
        expect.objectContaining({ language: 'es' }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText('· Peón')).toBeDefined();
    });

    const zorroBtn = screen.getByRole('button', { name: 'Zorro' });
    expect(within(zorroBtn).getByRole('tooltip', { hidden: true }).textContent).toBe('Zorro');
    fireEvent.mouseEnter(zorroBtn);
    expect(screen.getByText('· Zorro')).toBeDefined();
  });

  it('re-translates an active hovered avatar inline label when the language changes', async () => {
    render(<Settings />);

    const foxBtn = await screen.findByRole('button', { name: 'Fox' });
    fireEvent.mouseEnter(foxBtn);
    expect(screen.getByText('· Fox')).toBeDefined();

    await act(async () => {
      await i18n.changeLanguage('fr');
    });

    expect(screen.getByText('· Renard')).toBeDefined();
    const renardBtn = screen.getByRole('button', { name: 'Renard' });
    expect(within(renardBtn).getByRole('tooltip', { hidden: true }).textContent).toBe('Renard');
  });
});
