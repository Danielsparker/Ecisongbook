import { doc, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';

import type { PromiseVerseSlideItem } from '../types';

export interface PresentationState {
  title: string;
  subtitle?: string; // e.g. "Song #12" or "John 3:16"
  slides: string[];
  currentSlideIndex: number;
  theme: 'dark' | 'light';
  backgroundThemeId?: string; // One of the 10 lyrical background themes
  blackScreen: boolean;
  fontSize: number; // in pixels
  fontFamily: string;
  fontWeight?: string; // '400', '600', '700', '800' or 'normal', 'bold', 'extrabold'
  alignment: 'left' | 'center' | 'right';
  activeType: 'song' | 'bible' | 'promiseVerse' | 'custom' | 'none';
  promiseVerseUrl?: string;
  promiseVerseReference?: string;
  promiseVerseSlides?: PromiseVerseSlideItem[];
  isExited?: boolean;
}

export const DEFAULT_STATE: PresentationState = {
  title: '',
  subtitle: '',
  slides: [],
  currentSlideIndex: 0,
  theme: 'dark',
  backgroundThemeId: 'midnight-sanctuary',
  blackScreen: false,
  fontSize: 48,
  fontFamily: 'font-baloo',
  fontWeight: '700',
  alignment: 'center',
  activeType: 'song',
  promiseVerseUrl: '',
  promiseVerseReference: '',
  promiseVerseSlides: [],
  isExited: false,
};

// Create a BroadcastChannel for modern browsers (with fallback to localStorage for iframe support)
let broadcastChannel: BroadcastChannel | null = null;
try {
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    broadcastChannel = new BroadcastChannel('eci-presentation');
  }
} catch (e) {
  console.warn('BroadcastChannel not supported or restricted in this environment', e);
}

/**
 * Splits song lyrics dynamically and intelligently into stanzas/slides.
 * If a stanza contains more than 5 lines, it's divided into smaller slides of 4 lines each
 * so they always fit standard screen proportions comfortably.
 */
export function splitLyricsToSlides(lyrics: string): string[] {
  if (!lyrics) return [];
  
  // Standardise newlines and split by double newlines (stanzas)
  const normalized = lyrics.replace(/\r\n/g, '\n');
  const stanzas = normalized.split(/\n\s*\n/);
  const slides: string[] = [];

  for (const stanza of stanzas) {
    const trimmed = stanza.trim();
    if (!trimmed) continue;

    const lines = trimmed.split('\n');
    // If a stanza is excessively long, split into chunks of 4 lines
    if (lines.length > 5) {
      for (let i = 0; i < lines.length; i += 4) {
        const chunk = lines.slice(i, i + 4).join('\n').trim();
        if (chunk) slides.push(chunk);
      }
    } else {
      slides.push(trimmed);
    }
  }

  return slides;
}

/**
 * Publishes presentation state to Firestore for cross-device/HDMI synchronization.
 */
export async function publishPresentationStateToFirestore(state: PresentationState) {
  try {
    const docRef = doc(db, 'presentation', 'active');
    const sanitizedPromiseSlides = Array.isArray(state.promiseVerseSlides)
      ? state.promiseVerseSlides.slice(0, 50).map((slide) => {
          const item: PromiseVerseSlideItem = {
            title: slide.title || '',
            imageUrl: slide.imageUrl || '',
            reference: slide.reference || '',
          };
          if (slide.id) {
            item.id = slide.id;
          }
          if (slide.month) {
            item.month = slide.month;
          }
          return item;
        })
      : [];

    await setDoc(docRef, {
      title: state.title || '',
      subtitle: state.subtitle || '',
      slides: state.slides || [],
      currentSlideIndex: Math.floor(state.currentSlideIndex ?? 0),
      theme: state.theme || 'dark',
      backgroundThemeId: state.backgroundThemeId || 'midnight-sanctuary',
      blackScreen: !!state.blackScreen,
      fontSize: Math.round(Number(state.fontSize) || 48),
      fontFamily: state.fontFamily || 'font-baloo',
      fontWeight: state.fontWeight || '700',
      alignment: state.alignment || 'center',
      activeType: state.activeType || 'song',
      promiseVerseUrl: state.promiseVerseUrl || '',
      promiseVerseReference: state.promiseVerseReference || '',
      promiseVerseSlides: sanitizedPromiseSlides,
      isExited: !!state.isExited,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.warn('Failed to publish presentation state to Firestore:', error);
    try {
      handleFirestoreError(error, OperationType.WRITE, 'presentation/active');
    } catch (e) {
      // Swallowed after logging structured error to preserve local UI presentation flow
    }
  }
}

/**
 * Publishes the presentation state to both BroadcastChannel and localStorage
 */
export function publishPresentationState(state: PresentationState) {
  if (typeof window === 'undefined') return;

  // Save to localStorage so if the presentation window is refreshed, it recovers state
  try {
    localStorage.setItem('eci_presentation_state', JSON.stringify(state));
  } catch (e) {}

  // Send via BroadcastChannel for real-time performance
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage(state);
    } catch (e) {
      console.error('Error posting presentation state to channel:', e);
    }
  }

  // Dispatch a storage event manually in case on the same page/window context
  try {
    const event = new Event('storage');
    window.dispatchEvent(event);
  } catch (e) {}

  // Publish to Firestore in the background for remote/external TV presentation sync
  publishPresentationStateToFirestore(state);
}

/**
 * Clears the presentation state across Firestore, BroadcastChannel, and LocalStorage
 */
export function clearPresentationState() {
  const clearedState: PresentationState = {
    ...DEFAULT_STATE,
    title: '',
    subtitle: '',
    slides: [],
    currentSlideIndex: 0,
    blackScreen: false,
    activeType: 'none',
    isExited: true,
  };
  publishPresentationState(clearedState);
}

/**
 * Retrieves the current persisted state
 */
export function getPresentationState(): PresentationState {
  if (typeof window === 'undefined') return DEFAULT_STATE;
  try {
    const raw = localStorage.getItem('eci_presentation_state');
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_STATE;
    const slides = Array.isArray(parsed.slides) ? parsed.slides : [];
    const rawIdx = typeof parsed.currentSlideIndex === 'number' && Number.isFinite(parsed.currentSlideIndex)
      ? parsed.currentSlideIndex
      : 0;
    const currentSlideIndex = slides.length > 0 ? Math.min(Math.max(0, rawIdx), slides.length - 1) : 0;
    return {
      ...DEFAULT_STATE,
      ...parsed,
      slides,
      currentSlideIndex,
    };
  } catch (e) {
    return DEFAULT_STATE;
  }
}

/**
 * Open the presentation window in fullscreen/popup/windowed configuration
 */
export function openPresentationWindow(
  options: boolean | { isNewWindow?: boolean; width?: number; height?: number; resizable?: boolean } = false
): Window | null {
  if (typeof window === 'undefined') return null;
  
  const isNewWindow = typeof options === 'boolean' ? options : (options?.isNewWindow ?? false);
  const width = typeof options === 'object' && options?.width ? options.width : 1024;
  const height = typeof options === 'object' && options?.height ? options.height : 768;
  const resizable = typeof options === 'object' && options?.resizable !== undefined ? (options.resizable ? 'yes' : 'no') : 'yes';

  const url = `${window.location.origin}${window.location.pathname}?mode=presentation`;
  const name = isNewWindow ? `eci-presentation-window-${Date.now()}` : 'eci-presentation-window';
  
  const features = `width=${width},height=${height},menubar=no,toolbar=no,location=no,status=no,personalbar=no,resizable=${resizable},scrollbars=no`;
  const win = window.open(url, name, features);
  if (win) {
    win.focus();
  }
  return win;
}

/**
 * Opens an independent, resizable presentation window specifically optimized for windowed multitasking
 */
export function openWindowedPresentation(isNewWindow: boolean = true): Window | null {
  return openPresentationWindow({
    isNewWindow,
    width: 980,
    height: 640,
    resizable: true
  });
}

/**
 * Gets the persisted global canvas theme ('light' | 'dark')
 */
export function getStoredCanvasTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  try {
    const storedCanvas = localStorage.getItem('canvas_theme');
    if (storedCanvas === 'light' || storedCanvas === 'dark') {
      return storedCanvas;
    }
    const storedTheme = localStorage.getItem('theme');
    if (storedTheme === 'light' || storedTheme === 'dark') {
      return storedTheme;
    }
  } catch (e) {}
  return 'dark';
}

/**
 * Sets the global canvas theme across the entire application and syncs with presentation
 */
export function setGlobalCanvasTheme(theme: 'light' | 'dark') {
  if (typeof window === 'undefined') return;
  
  try {
    localStorage.setItem('canvas_theme', theme);
    localStorage.setItem('theme', theme);
  } catch (e) {}

  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
    document.documentElement.setAttribute('data-canvas-theme', 'dark');
  } else {
    document.documentElement.classList.remove('dark');
    document.documentElement.setAttribute('data-canvas-theme', 'light');
  }

  // Update presentation state if it exists
  const currentPres = getPresentationState();
  if (currentPres && currentPres.theme !== theme) {
    const updated = { ...currentPres, theme };
    publishPresentationState(updated);
  }

  // Dispatch custom event for immediate reactive updates across components
  window.dispatchEvent(new CustomEvent('canvasThemeChange', { detail: { theme } }));
}
