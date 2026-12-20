import {Button} from '../ui/button'
import { useAchievementGallery } from '../shell/AchievementGallery';
import { openNotification } from '../shell/notificationDestination';
import React, { useEffect, useRef, useState } from 'react';
import { Bell, Palette, Check } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { THEME_OPTIONS, ACCENT_PRESETS } from '../../data/mockData';

export function DashboardActions() {
  const { theme, setTheme, density, setDensity, accentColor, setAccentColor, notifications,
    markAllNotificationsRead, markNotificationRead, setRoute } = useApp();
  const gallery = useAchievementGallery();
  const { openCompanionMessage } = useAssistant();
  const unreadNotifications = notifications.filter(n => !n.read).length;
  const [openMenu, setOpenMenu] = useState<'notifications' | 'theme' | null>(null);
  const popoverHostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverHostRef.current && !popoverHostRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);


  return (
    <div ref={popoverHostRef} className="relative flex items-center gap-1">
      {(['theme', 'notifications'] as const).map(menu => {
        const isBell = menu === 'notifications';
        const Icon = isBell ? Bell : Palette;
        const label = isBell ? `Notifications (${unreadNotifications} unread)` : 'Theme and appearance';
        return (
          <Button variant="outline" size="icon" key={menu} type="button" title={label} aria-label={label}
            aria-haspopup="dialog" aria-expanded={openMenu === menu}
            onClick={() => setOpenMenu(current => current === menu ? null : menu)}
            className="dash-tool relative grid size-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] aria-expanded:bg-[var(--accent-soft)] aria-expanded:text-[var(--accent)]">
            <Icon size={16} strokeWidth={1.75} />
            {isBell && unreadNotifications > 0 && (
              <span aria-hidden="true" className="absolute -right-1 -top-1 rounded-full px-1 min-w-4 text-[10px] leading-4 font-semibold bg-[var(--accent)] text-[var(--accent-fg)]">
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </Button>
        );
      })}
      {/* Popover: Theme & Appearance */}
      {openMenu === 'theme' && (
        <div
          role="dialog"
          aria-label="Theme and appearance quick switcher"
          className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)] max-h-[65vh] overflow-y-auto rounded-xl p-3 z-50 space-y-3"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            boxShadow: 'var(--shadow-floating)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--text-primary)]">Theme</span>
            <div
              className="flex items-center p-0.5 rounded-lg text-[11px]"
              style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
            >
              {(['compact', 'comfortable'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDensity(d)}
                  className="px-2 py-0.5 rounded-md capitalize transition-colors"
                  style={{
                    backgroundColor: density === d ? 'var(--bg-surface)' : 'transparent',
                    color: density === d ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {THEME_OPTIONS.map((t) => {
              const active = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTheme(t.id)}
                  className="flex items-center gap-2 p-2 rounded-lg text-left transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                    border: active ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
                  }}
                >
                  <span
                    className="w-4 h-4 rounded-full shrink-0 border"
                    style={{ backgroundColor: t.swatches[0], borderColor: t.swatches[2] }}
                  />
                  <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                    {t.name}
                  </span>
                </button>
              );
            })}
          </div>

          <div>
            <div className="text-[11px] font-medium text-[var(--text-muted)] mb-1.5">Accent Color</div>
            <div className="flex items-center justify-between gap-1.5">
              {ACCENT_PRESETS.map((a) => (
                <button
                  key={a.hex}
                  type="button"
                  onClick={() => setAccentColor(a.hex)}
                  aria-label={`Set accent color ${a.name}`}
                  className="w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110"
                  style={{ backgroundColor: a.hex }}
                >
                  {accentColor.toLowerCase() === a.hex.toLowerCase() && (
                    <Check className="w-3.5 h-3.5 text-white" strokeWidth={2.5} />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Popover: Notifications */}
      {openMenu === 'notifications' && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-4rem)] rounded-xl overflow-hidden z-50"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            boxShadow: 'var(--shadow-floating)',
          }}
        >
          <div
            className="flex items-center justify-between px-3.5 py-2.5"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              Notifications
            </span>
            {unreadNotifications > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="text-[11.5px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {notifications.length === 0 ? (
              <p className="px-3.5 py-5 text-center text-[12px] text-[var(--text-muted)]">
                You’re all caught up.
              </p>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    openNotification(n, setRoute, openCompanionMessage, gallery?.destination);
                    setOpenMenu(null);

                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-surface-hover)] transition-colors"
                  style={{ backgroundColor: n.read ? 'transparent' : 'var(--accent-soft)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                      {n.title}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                      {n.time}
                    </span>
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                    {n.detail}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
