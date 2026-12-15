/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuthState } from 'react-firebase-hooks/auth';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  doc,
} from 'firebase/firestore';
import { motion, AnimatePresence } from 'motion/react';
import {
  Music2,
  Loader2,
  Plus,
  BookOpen,
  Sparkles,
  Globe,
  Tv,
  AlertCircle,
  CheckCircle2,
  LogIn,
  X,
  Clock,
  Crown,
} from 'lucide-react';

import {
  auth,
  db,
  loginWithGoogle,
  logout,
  getFirebaseAuthErrorMessage,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import { Song } from './types';
import { Navbar } from './components/Navbar';
import { SongSearch } from './components/SongSearch';
import { SongCard } from './components/SongCard';
import { BibleReader } from './components/BibleReader';
import { PromiseVerseManager } from './components/PromiseVerseManager';
import { DiscoverSongs } from './components/DiscoverSongs';
import { LyricsModal } from './components/LyricsModal';
import { SubmitSongDialog, getSuggestedSongNo } from './components/SubmitSongDialog';
import { EditSongDialog } from './components/EditSongDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Button } from '@/components/ui/button';
import { PresentationWindow } from './components/PresentationWindow';
import { PresenterControl } from './components/PresenterControl';
import { presenterManager } from './services/presenterManager';
import { tcwApiService } from './services/tcwApiService';
import { premiumService } from './services/premiumService';
import { songbookService } from './services/songbookService';
import type { PremiumStatusResponse } from './lib/premiumLifecycle';
import PremiumReturn from './components/PremiumReturn';
import { ExternalCopyrightConsentDialog, hasAcknowledgedExternalCopyright } from './components/CopyrightNotice';
import { Footer } from './components/Footer';
import { LandingSections } from './components/LandingSections';
import { SeoGuidePage } from './components/SeoGuidePage';
import {
  BRAND_HERO_HEADLINE,
  SeoRoutePath,
  isKnownSeoPath,
  normalizePathname,
  resolveSeoRoute,
} from './config/seo';
import { applyRuntimeSeo } from './utils/seo';
import {
  clearLegacyGlobalSongCache,
  loadUserCachedSongs,
  saveUserCachedSongs,
} from './utils/cacheRecovery';

const SESSION_EXTERNAL_SONGS_KEY = 'eci_session_external_songs';

const loadSessionExternalSongs = (): Song[] => {
  try {
    const raw = sessionStorage.getItem(SESSION_EXTERNAL_SONGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is Song => Boolean(s && typeof s === 'object')) : [];
  } catch {
    return [];
  }
};

function getSongTimestampMs(raw: any): number {
  if (!raw) return 0;
  if (typeof raw?.toMillis === 'function') return raw.toMillis();
  if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const t = Date.parse(raw);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

export default function App() {
  const getUrlModeParams = () => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    return {
      isPresentation: mode === 'presentation',
      isControl: mode === 'control' || mode === 'presenter' || mode === 'studio',
      songId: params.get('songId'),
    };
  };

  const initialUrlState = useMemo(getUrlModeParams, []);
  const isPresentationMode = initialUrlState.isPresentation;
  const [isPresenterControlMode, setIsPresenterControlMode] = useState(initialUrlState.isControl);
  const [urlSongId, setUrlSongId] = useState<string | null>(initialUrlState.songId);
  const [currentPath, setCurrentPath] = useState<string>(() => normalizePathname(window.location.pathname));

  const [user, loading] = useAuthState(auth);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [serverIsAdmin, setServerIsAdmin] = useState(false);

  const [supabaseSongs, setSupabaseSongs] = useState<Song[]>([]);
  const [firestoreSongs, setFirestoreSongs] = useState<Song[]>([]);
  const [isLoadingMySongs, setIsLoadingMySongs] = useState(false);

  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [externalSongs, setExternalSongs] = useState<Song[]>(loadSessionExternalSongs);
  const [presenterSong, setPresenterSong] = useState<Song | null>(null);
  const [activeTab, setActiveTab] = useState<'songs' | 'discover' | 'bible' | 'promiseVerse'>(() => {
    try {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam === 'external') return 'discover';
      if (tabParam === 'promiseVerse' || tabParam === 'discover' || tabParam === 'bible' || tabParam === 'songs') {
        return tabParam;
      }
    } catch {}
    return 'songs';
  });
  const [checkoutReturnNotice, setCheckoutReturnNotice] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('checkout') === 'return';
    } catch {
      return false;
    }
  });
  const [premiumStatus, setPremiumStatus] = useState<PremiumStatusResponse | null>(null);
  const [isLoadingPremium, setIsLoadingPremium] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [editingSong, setEditingSong] = useState<Song | null>(null);
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialView, setSettingsInitialView] = useState<'main' | 'contributors' | 'copyright'>('main');
  const [pendingExternalSong, setPendingExternalSong] = useState<Song | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [songbookNotice, setSongbookNotice] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [savingSourceId, setSavingSourceId] = useState<string | null>(null);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      return localStorage.getItem('theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [canvasTheme, setCanvasTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('eci_canvas_theme') as 'light' | 'dark') || 'dark';
    } catch {
      return 'dark';
    }
  });
  const [publicSubmissions, setPublicSubmissions] = useState(true);

  const isAdmin = useMemo(() => {
    return serverIsAdmin || userRole === 'admin';
  }, [serverIsAdmin, userRole]);

  const canSubmit = useMemo(() => {
    // Every authenticated user can manage their own personal "My Songs" library
    return Boolean(user);
  }, [user]);

  // Strictly isolated personal "My Songs" list (never leaks other users or shared external catalogue)
  const songs = useMemo(() => {
    if (!user?.uid) return [];
    const linkedLegacyIds = new Set(
      supabaseSongs.map((s) => s.legacyFirestoreId).filter((id): id is string => Boolean(id))
    );
    const merged: Song[] = [
      ...supabaseSongs,
      ...firestoreSongs.filter(
        (fsSong) => fsSong.submittedBy === user.uid && (!fsSong.id || !linkedLegacyIds.has(fsSong.id))
      ),
    ];
    merged.sort((a, b) => getSongTimestampMs(b.createdAt) - getSongTimestampMs(a.createdAt));
    return merged;
  }, [user?.uid, supabaseSongs, firestoreSongs]);

  useEffect(() => {
    clearLegacyGlobalSongCache();
  }, []);

  useEffect(() => {
    if (user?.uid && songs.length > 0) {
      saveUserCachedSongs(user.uid, songs);
    }
  }, [user?.uid, songs]);

  const savedSourceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of songs) {
      if (s.sourceSongId) {
        ids.add(s.sourceSongId);
      }
    }
    return ids;
  }, [songs]);

  // Auto-dismiss transient songbook banner
  useEffect(() => {
    if (!songbookNotice) return;
    const t = window.setTimeout(() => setSongbookNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [songbookNotice]);

  // Keep SEO document head, canonicals, and Schema.org JSON-LD synced with route & presentation modes
  useEffect(() => {
    applyRuntimeSeo({
      pathname: currentPath,
      isPresentationMode,
      isControlMode: isPresenterControlMode || isStudioOpen,
    });
  }, [currentPath, isPresentationMode, isPresenterControlMode, isStudioOpen]);

  const handleLogin = useCallback(async (): Promise<boolean> => {
    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const signedInUser = await loginWithGoogle();
      return Boolean(signedInUser || auth.currentUser);
    } catch (err) {
      setAuthError(getFirebaseAuthErrorMessage(err));
      return false;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const handleAddClick = () => {
    if (!user) {
      setSongbookNotice({
        type: 'info',
        text: 'Sign in with Google to add personal songs to your My Songs library.',
      });
      handleLogin();
      return;
    }
    setIsSubmitOpen(true);
  };

  const addExternalSongToSession = (song: Song) => {
    setExternalSongs(prev => {
      const filtered = prev.filter(s => (song.id ? s.id !== song.id : s.title !== song.title));
      const next = [song, ...filtered].slice(0, 20);
      try {
        sessionStorage.setItem(SESSION_EXTERNAL_SONGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const launchSongInControlCenter = (song: Song) => {
    if (song.isExternal) {
      addExternalSongToSession(song);
    }
    setSelectedSong(null);
    setPresenterSong(song);
    presenterManager.presentSong(song, true);
    setIsStudioOpen(true);
    setIsPresenterControlMode(true);
    if (song.id) {
      setUrlSongId(song.id);
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('mode', 'control');
      if (song.id) {
        url.searchParams.set('songId', song.id);
      }
      window.history.pushState({}, '', url.toString());
    } catch {}
  };

  const handlePresentSong = (song: Song) => {
    if (song.isExternal && !hasAcknowledgedExternalCopyright()) {
      setPendingExternalSong(song);
      return;
    }
    launchSongInControlCenter(song);
  };

  const handlePresentExternalSong = (extSong: Song) => {
    if (!hasAcknowledgedExternalCopyright()) {
      setPendingExternalSong(extSong);
      return;
    }
    launchSongInControlCenter(extSong);
  };

  const handleUpdateSong = async (
    songId: string,
    updatedData: { title: string; songNo: number; genre: string; lyrics: string }
  ) => {
    const existingSong = songs.find((s) => s.id === songId);
    if (existingSong?.storageBackend === 'supabase') {
      const res = await songbookService.updateMySong(songId, updatedData);
      setSupabaseSongs(res.songs);
      if (selectedSong?.id === songId) {
        setSelectedSong(res.song);
      }
      return;
    }

    try {
      const songRef = doc(db, 'songs', songId);
      await updateDoc(songRef, {
        ...updatedData,
        updatedAt: serverTimestamp(),
      });
      if (selectedSong?.id === songId) {
        setSelectedSong((prev) => (prev ? { ...prev, ...updatedData } : null));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `songs/${songId}`);
    }
  };

  const handleDeleteSong = async (songId: string) => {
    const existingSong = songs.find((s) => s.id === songId);
    if (existingSong?.storageBackend === 'supabase') {
      const nextSongs = await songbookService.deleteMySong(songId);
      setSupabaseSongs(nextSongs);
      if (selectedSong?.id === songId) {
        setSelectedSong(null);
      }
      if (editingSong?.id === songId) {
        setEditingSong(null);
      }
      return;
    }

    try {
      await deleteDoc(doc(db, 'songs', songId));
      if (selectedSong?.id === songId) {
        setSelectedSong(null);
      }
      if (editingSong?.id === songId) {
        setEditingSong(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `songs/${songId}`);
    }
  };

  // Fetch server-verified admin role + Firestore user profile role on authentication change
  useEffect(() => {
    if (!user) {
      setUserRole(null);
      setServerIsAdmin(false);
      return;
    }

    setAuthError(null);
    let cancelled = false;

    songbookService
      .getAdminRole()
      .then((res) => {
        if (!cancelled) {
          setServerIsAdmin(Boolean(res.isAdmin));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServerIsAdmin(false);
        }
      });

    const userRef = doc(db, 'users', user.uid);
    const unsubscribeUser = onSnapshot(
      userRef,
      (docSnap) => {
        if (docSnap.exists()) {
          setUserRole(docSnap.data().role || 'user');
        } else {
          setUserRole('user');
        }
      },
      () => {
        // Ignore transient permission checks before user doc exists
      }
    );

    return () => {
      cancelled = true;
      unsubscribeUser();
    };
  }, [user]);

  const refreshMySongs = useCallback(async (uid: string) => {
    setIsLoadingMySongs(true);
    try {
      const res = await songbookService.listMySongs();
      if (auth.currentUser?.uid === uid) {
        if (res.songs.length > 0) {
          setSupabaseSongs(res.songs);
        } else if (!res.schemaMissing) {
          setSupabaseSongs([]);
        }
      }
    } catch {
      // Keep user-scoped cached/Firestore songs intact on transient failure
    } finally {
      if (auth.currentUser?.uid === uid) {
        setIsLoadingMySongs(false);
      }
    }
  }, []);

  // Load ONLY the signed-in user's personal songs (Supabase user_songs + legacy Firestore submittedBy == uid)
  useEffect(() => {
    if (!user?.uid) {
      setSupabaseSongs([]);
      setFirestoreSongs([]);
      setIsLoadingMySongs(false);
      return;
    }

    const uid = user.uid;
    const cachedForUser = loadUserCachedSongs(uid);
    if (cachedForUser.length > 0) {
      setSupabaseSongs(cachedForUser.filter((s) => s.storageBackend === 'supabase'));
      setFirestoreSongs(cachedForUser.filter((s) => s.storageBackend !== 'supabase'));
    } else {
      setSupabaseSongs([]);
      setFirestoreSongs([]);
    }

    refreshMySongs(uid);

    const qPersonalFirestore = query(
      collection(db, 'songs'),
      where('submittedBy', '==', uid)
    );
    const unsubscribePersonalFirestore = onSnapshot(
      qPersonalFirestore,
      (snapshot) => {
        const docs = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          storageBackend: 'firestore' as const,
          ...docSnap.data(),
        })) as Song[];
        setFirestoreSongs(docs);
      },
      (err) => {
        console.error('Firestore personal songs fetch error:', err);
      }
    );

    return () => {
      unsubscribePersonalFirestore();
    };
  }, [user?.uid, refreshMySongs]);

  // Listen to global config flag cleanly
  useEffect(() => {
    const settingsUnsubscribe = onSnapshot(
      doc(db, 'config', 'global'),
      (docSnap) => {
        if (docSnap.exists()) {
          setPublicSubmissions(docSnap.data().publicSubmissions ?? true);
        }
      },
      () => {}
    );

    return () => {
      settingsUnsubscribe();
    };
  }, []);

  const refreshPremiumStatus = async () => {
    setIsLoadingPremium(true);
    try {
      const status = await premiumService.getPremiumStatus();
      setPremiumStatus(status);
      if (status.hasAccess) {
        setCheckoutReturnNotice(false);
      }
    } catch {
      // Leave current state intact on transient network failure
    } finally {
      setIsLoadingPremium(false);
    }
  };

  useEffect(() => {
    refreshPremiumStatus();
  }, [user?.uid]);

  // Re-verify subscription entitlement when returning to tab (e.g., from hosted Dodo checkout or Customer Portal)
  useEffect(() => {
    const handleFocus = () => {
      if (user) {
        refreshPremiumStatus();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [user?.uid]);

  // If user just returned from Dodo checkout, poll briefly for webhook confirmation without blindly unlocking
  useEffect(() => {
    if (!checkoutReturnNotice || !user || premiumStatus?.hasAccess) return;
    const timer = window.setInterval(() => {
      refreshPremiumStatus();
    }, 3500);
    const stopTimer = window.setTimeout(() => {
      window.clearInterval(timer);
    }, 30000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stopTimer);
    };
  }, [checkoutReturnNotice, user?.uid, premiumStatus?.hasAccess]);

  useEffect(() => {
    try {
      if (isDarkMode) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('theme', 'light');
      }
    } catch {
      // Ignore storage access errors in restricted iframes
    }
  }, [isDarkMode]);

  const filteredSongs = useMemo(() => {
    return songs.filter(song => {
      const searchLower = searchQuery.toLowerCase();
      const title = (song.title || "").toLowerCase();
      const genre = (song.genre || "").toLowerCase();
      const songNo = (song.songNo !== undefined && song.songNo !== null) ? song.songNo.toString() : "";

      return (
        title.includes(searchLower) ||
        genre.includes(searchLower) ||
        songNo.includes(searchLower)
      );
    });
  }, [songs, searchQuery]);

  const suggestedSongNo = useMemo(() => {
    return getSuggestedSongNo(songs);
  }, [songs]);

  const handleSubmitSong = async (songData: { title: string; songNo: number; genre: string; lyrics: string }) => {
    const activeUser = user || auth.currentUser;
    if (!activeUser) {
      setSongbookNotice({
        type: 'info',
        text: 'Please sign in with Google to save songs to My Songs.',
      });
      return;
    }

    try {
      const created = await songbookService.createMySong({
        title: songData.title,
        songNo: songData.songNo,
        genre: songData.genre,
        lyrics: songData.lyrics,
      });
      setSupabaseSongs(created.songs);
      setSongbookNotice({
        type: 'success',
        text: `"${songData.title}" added to My Songs.`,
      });
    } catch (err: any) {
      if (err?.code === 'DB_SCHEMA_MISSING') {
        try {
          await addDoc(collection(db, 'songs'), {
            ...songData,
            submittedBy: activeUser.uid,
            createdAt: serverTimestamp(),
          });
          setSongbookNotice({
            type: 'success',
            text: `"${songData.title}" added to My Songs.`,
          });
        } catch (fsErr) {
          handleFirestoreError(fsErr, OperationType.CREATE, 'songs');
        }
      } else {
        setSongbookNotice({
          type: 'error',
          text: err?.message || 'Unable to save song to My Songs.',
        });
      }
    }
  };

  const handleSaveExternalToMySongs = async (extSong: Song): Promise<boolean> => {
    let activeUid = user?.uid || auth.currentUser?.uid;
    if (!activeUid) {
      const signedIn = await handleLogin();
      activeUid = auth.currentUser?.uid;
      if (!signedIn || !activeUid) {
        setSongbookNotice({
          type: 'info',
          text: 'Sign in with Google to save external songs to your personal My Songs library.',
        });
        return false;
      }
    }

    const sourceId = extSong.sourceSongId || extSong.id || extSong.title;
    if (savedSourceIds.has(sourceId)) {
      setSongbookNotice({
        type: 'info',
        text: `"${extSong.title}" is already saved in your My Songs library.`,
      });
      return true;
    }

    setSavingSourceId(sourceId);
    try {
      const nextNo = getSuggestedSongNo(songs);
      const res = await songbookService.createMySong({
        title: extSong.title,
        songNo: nextNo,
        genre: extSong.genre || 'Worship',
        lyrics: extSong.lyrics,
        transliteration: extSong.transliteration || null,
        artist: extSong.artist || null,
        album: extSong.album || null,
        songKey: extSong.key || null,
        tempo: extSong.tempo ?? null,
        chords: extSong.chords || null,
        sourceSongId: sourceId,
        sourceName: extSong.source || 'External Songbook',
        sourceUrl: extSong.sourceUrl || null,
      });
      setSupabaseSongs(res.songs);
      setSongbookNotice({
        type: res.alreadySaved ? 'info' : 'success',
        text: res.alreadySaved
          ? `"${extSong.title}" is already in your My Songs library.`
          : `Saved an independent copy of "${extSong.title}" to My Songs.`,
      });
      return true;
    } catch (err: any) {
      if (err?.code === 'DB_SCHEMA_MISSING') {
        try {
          await addDoc(collection(db, 'songs'), {
            title: extSong.title.slice(0, 200),
            songNo: getSuggestedSongNo(songs),
            genre: (extSong.genre || 'Worship').slice(0, 100),
            lyrics: extSong.lyrics.slice(0, 10000),
            submittedBy: activeUid,
            createdAt: serverTimestamp(),
          });
          setSongbookNotice({
            type: 'success',
            text: `Saved "${extSong.title}" to My Songs.`,
          });
          return true;
        } catch (fsErr) {
          handleFirestoreError(fsErr, OperationType.CREATE, 'songs');
        }
      }
      setSongbookNotice({
        type: 'error',
        text: err?.message || 'Failed to save external song to My Songs.',
      });
      return false;
    } finally {
      setSavingSourceId(null);
    }
  };

  // Listen to popstate so browser Back/Forward smoothly syncs Control Center & SEO routes
  useEffect(() => {
    const handlePopState = () => {
      const next = getUrlModeParams();
      setIsPresenterControlMode(next.isControl);
      setIsStudioOpen(next.isControl);
      setUrlSongId(next.songId);
      setCurrentPath(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Resolve external song if Control Center loads directly with ?songId=tcw-...
  useEffect(() => {
    if (!(isPresenterControlMode || isStudioOpen)) return;
    if (!urlSongId || !urlSongId.startsWith('tcw-')) return;
    const alreadyLoaded =
      (presenterSong && presenterSong.id === urlSongId) ||
      externalSongs.some(s => s.id === urlSongId);
    if (alreadyLoaded) return;

    const slug = urlSongId.slice(4);
    if (!slug) return;
    tcwApiService.getSongDetail(slug)
      .then(detail => {
        const normalized = tcwApiService.normalizeTCWSong(detail);
        addExternalSongToSession(normalized);
        setPresenterSong(normalized);
      })
      .catch(() => {});
  }, [isPresenterControlMode, isStudioOpen, urlSongId]);

  const navigateToPath = (path: SeoRoutePath) => {
    setIsStudioOpen(false);
    setIsPresenterControlMode(false);
    setPresenterSong(null);
    setUrlSongId(null);
    setCurrentPath(path);
    try {
      window.history.pushState({}, '', path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {}
  };

  const navigateToHome = () => {
    setIsStudioOpen(false);
    setIsPresenterControlMode(false);
    setPresenterSong(null);
    setUrlSongId(null);
    setCurrentPath('/');
    try {
      window.history.pushState({}, '', '/');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {}
  };

  if (currentPath === '/premium/return') {
    return (
      <PremiumReturn
        onGoPromiseVerse={() => {
          setActiveTab('promiseVerse');
          setCheckoutReturnNotice(true);
          setCurrentPath('/');
          try {
            window.history.pushState({}, '', '/?tab=promiseVerse&checkout=return');
          } catch {}
          refreshPremiumStatus();
        }}
        onGoHome={navigateToHome}
      />
    );
  }

  if (isPresentationMode) {
    return <PresentationWindow />;
  }

  if (isPresenterControlMode || isStudioOpen) {
    const initialPresenterSong =
      presenterSong ||
      (urlSongId
        ? [...songs, ...externalSongs].find((s) => s.id === urlSongId)
        : undefined) ||
      selectedSong ||
      songs[0] ||
      externalSongs[0] ||
      null;

    return (
      <PresenterControl
        songs={songs}
        initialActiveSong={initialPresenterSong}
        onGoHome={navigateToHome}
        onExit={() => {
          navigateToHome();
          try {
            window.close();
          } catch {}
        }}
        isDarkMode={isDarkMode}
        canvasTheme={canvasTheme}
        onToggleCanvasTheme={(theme) => {
          setCanvasTheme(theme);
          try {
            localStorage.setItem('eci_canvas_theme', theme);
          } catch {}
        }}
        premiumHasAccess={Boolean(user && premiumStatus?.hasAccess)}
        onOpenPromiseUpgrade={() => {
          setActiveTab('promiseVerse');
          navigateToHome();
        }}
        onSaveExternalToMySongs={handleSaveExternalToMySongs}
        savedSourceIds={savedSourceIds}
        savingSourceId={savingSourceId}
      />
    );
  }

  if (loading && isLoadingMySongs) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-brand-600" />
          <p className="text-sm font-medium text-slate-500">Loading Tamil Worship Lyrics...</p>
        </div>
      </div>
    );
  }

  const handleOpenStudio = (songId?: string) => {
    setIsStudioOpen(true);
    setIsPresenterControlMode(true);
    if (songId) {
      setUrlSongId(songId);
    }
    try {
      const url = new URL(window.location.href);
      url.pathname = '/';
      url.searchParams.set('mode', 'control');
      if (songId) {
        url.searchParams.set('songId', songId);
      }
      window.history.pushState({}, '', url.toString());
    } catch {}
  };

  const isGuidePage = currentPath !== '/' && isKnownSeoPath(currentPath);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 transition-colors duration-300">
        <Navbar
          user={user}
          onLogin={handleLogin}
          onLogout={logout}
          onAddSong={handleAddClick}
          onOpenSettings={() => {
            setSettingsInitialView('main');
            setIsSettingsOpen(true);
          }}
          onOpenStudio={() => handleOpenStudio(presenterSong?.id || selectedSong?.id)}
          onNavigatePath={navigateToPath}
          currentPath={currentPath}
          canSubmit={canSubmit}
          isLoggingIn={isLoggingIn}
        />

        {authError && (
          <div className="container mx-auto px-4 pt-4">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{authError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                aria-label="Dismiss sign-in error"
                className="rounded-lg p-1 hover:bg-rose-500/15 transition-colors cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {songbookNotice && (
          <div className="container mx-auto px-4 pt-4">
            <div
              role="status"
              className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
                songbookNotice.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                  : songbookNotice.type === 'error'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                    : 'border-brand-500/30 bg-brand-500/10 text-brand-900 dark:text-brand-200'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {songbookNotice.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-brand-600 dark:text-brand-400" />
                )}
                <span>{songbookNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setSongbookNotice(null)}
                aria-label="Dismiss notification"
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <main className="container mx-auto px-4 py-10 sm:py-12 flex-1">
          {isGuidePage ? (
            <SeoGuidePage
              route={resolveSeoRoute(currentPath)}
              onNavigatePath={navigateToPath}
              onLaunchAction={(target) => {
                if (target === 'studio') {
                  handleOpenStudio(presenterSong?.id || selectedSong?.id);
                } else {
                  setActiveTab(target);
                  navigateToHome();
                }
              }}
            />
          ) : (
            <>
              {/* 1. Hero Section */}
              <section className="mb-14 text-center">
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4 }}
                  className="space-y-4"
                >
                  <p className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                    Tamil Christian Worship Songbook · Live Church Presentation
                  </p>
                  <h1 className="mx-auto max-w-4xl text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1] [text-wrap:balance]">
                    {BRAND_HERO_HEADLINE}
                  </h1>
                  <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">
                    {activeTab === 'songs'
                      ? 'Keep your private church and personal Tamil worship lyrics organized in one place, isolated to your account and ready for live presentation.'
                      : activeTab === 'discover'
                        ? 'Browse the shared External Songbook catalogue (16,000+ Tamil Christian songs), preview lyrics & chords, present live, or save copies to My Songs.'
                        : activeTab === 'bible'
                          ? 'Read, search, and present Tamil and English Scripture verses seamlessly during worship.'
                          : 'Browse and project monthly promise verse wallpapers directly onto your church screen.'}
                  </p>

                  {/* Presentation CTA */}
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2 pb-4">
                    <Button
                      onClick={() => handleOpenStudio(presenterSong?.id || selectedSong?.id)}
                      className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-6 h-11 font-semibold gap-2 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Tv className="h-4 w-4" />
                      <span>Explore Presentation</span>
                    </Button>
                  </div>
                </motion.div>

                <motion.div
                  id="workspace"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.15, duration: 0.4 }}
                  className="scroll-mt-24 flex flex-col items-center gap-7 pt-4"
                >
                  {/* Interactive Tab Switcher */}
                  <div className="flex p-1 bg-slate-100 dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-inner flex-wrap justify-center gap-1">
                    <button
                      onClick={() => setActiveTab('songs')}
                      className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === 'songs' ? 'text-white' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab === 'songs' && (
                        <motion.div
                          layoutId="active-tab"
                          className="absolute inset-0 bg-brand-600 rounded-xl shadow-lg shadow-brand-500/20"
                          transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                        />
                      )}
                      <Music2 className="relative z-10 h-4 w-4" />
                      <span className="relative z-10">My Songs</span>
                    </button>

                    <button
                      onClick={() => setActiveTab('discover')}
                      className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === 'discover' ? 'text-white' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab === 'discover' && (
                        <motion.div
                          layoutId="active-tab"
                          className="absolute inset-0 bg-purple-600 rounded-xl shadow-lg shadow-purple-500/20"
                          transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                        />
                      )}
                      <Globe className="relative z-10 h-4 w-4" />
                      <span className="relative z-10">External Songbook</span>
                    </button>

                    <button
                      onClick={() => setActiveTab('bible')}
                      className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === 'bible' ? 'text-white' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab === 'bible' && (
                        <motion.div
                          layoutId="active-tab"
                          className="absolute inset-0 bg-brand-600 rounded-xl shadow-lg shadow-brand-500/20"
                          transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                        />
                      )}
                      <BookOpen className="relative z-10 h-4 w-4" />
                      <span className="relative z-10">Bible</span>
                      <span
                        className={`relative z-10 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider leading-none transition-colors ${
                          activeTab === 'bible'
                            ? 'bg-white/20 text-white border border-white/25'
                            : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25'
                        }`}
                      >
                        <Clock className="h-2.5 w-2.5 shrink-0" />
                        <span>Soon</span>
                      </span>
                    </button>

                    <button
                      onClick={() => setActiveTab('promiseVerse')}
                      className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === 'promiseVerse' ? 'text-slate-950' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab === 'promiseVerse' && (
                        <motion.div
                          layoutId="active-tab"
                          className="absolute inset-0 bg-amber-400 rounded-xl shadow-lg shadow-amber-500/20"
                          transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                        />
                      )}
                      <Sparkles className="relative z-10 h-4 w-4" />
                      <span className="relative z-10">Promise Verse</span>
                      <span
                        className={`relative z-10 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider leading-none transition-colors ${
                          activeTab === 'promiseVerse'
                            ? 'bg-slate-950/15 text-slate-950 border border-slate-950/20'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25'
                        }`}
                      >
                        <Crown className="h-2.5 w-2.5 shrink-0" />
                        <span>Pro</span>
                      </span>
                    </button>
                  </div>

                  {activeTab !== 'discover' && (
                    <SongSearch
                      value={searchQuery}
                      onChange={setSearchQuery}
                      placeholder={activeTab === 'songs' ? "Search your personal Tamil or English songs, numbers, or genre..." : "Browse Bible Chapters..."}
                    />
                  )}
                </motion.div>
              </section>

              {/* Workspace Grid Section */}
              <section>
                {activeTab !== 'discover' && (
                  <div className="mb-8 flex items-center justify-between gap-4">
                    <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                      {searchQuery
                        ? 'Search Results'
                        : activeTab === 'songs'
                          ? 'My Songs'
                          : activeTab === 'bible'
                            ? 'Bible Database'
                            : 'Promise Verse Wallpapers'}
                    </h2>
                    <div className="flex items-center gap-3">
                      {activeTab === 'songs' && user && (
                        <Button
                          size="sm"
                          onClick={handleAddClick}
                          className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white gap-1.5 cursor-pointer"
                        >
                          <Plus className="h-4 w-4" />
                          <span>Add Song</span>
                        </Button>
                      )}
                      {(activeTab === 'songs' || activeTab === 'promiseVerse') && (
                        <span className="text-sm text-slate-500 tabular-nums">
                          {activeTab === 'songs'
                            ? `${filteredSongs.length} song${filteredSongs.length === 1 ? '' : 's'}`
                            : 'Monthly Wallpapers'}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.25 }}
                  >
                    {activeTab === 'songs' ? (
                      !user ? (
                        <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40">
                          <div className="mb-4 rounded-full bg-slate-100 dark:bg-slate-900 p-5">
                            <Music2 className="h-9 w-9 text-brand-600 dark:text-brand-400" />
                          </div>
                          <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
                            Your Personal Song Library
                          </h3>
                          <p className="text-sm text-slate-500 mt-1.5 max-w-md">
                            Sign in with Google to add your own worship lyrics or save favorites from the shared External Songbook into your private library.
                          </p>
                          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                            <Button
                              onClick={handleLogin}
                              disabled={isLoggingIn}
                              className="gap-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl cursor-pointer"
                            >
                              {isLoggingIn ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <LogIn className="h-4 w-4" />
                              )}
                              <span>Sign In with Google</span>
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => setActiveTab('discover')}
                              className="gap-2 rounded-xl border-slate-200 dark:border-slate-700 cursor-pointer"
                            >
                              <Globe className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                              <span>Browse External Songbook</span>
                            </Button>
                          </div>
                        </div>
                      ) : isLoadingMySongs && filteredSongs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40">
                          <Loader2 className="h-8 w-8 animate-spin text-brand-600 mb-3" />
                          <p className="text-sm text-slate-500">Loading your personal songs...</p>
                        </div>
                      ) : filteredSongs.length > 0 ? (
                        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                          {filteredSongs.map((song) => (
                            <motion.div
                              key={song.id}
                              layout
                              initial={{ opacity: 0, scale: 0.95 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.95 }}
                              transition={{ duration: 0.2 }}
                            >
                              <SongCard
                                song={song}
                                onView={setSelectedSong}
                                onPresent={handlePresentSong}
                                onEdit={(s) => setEditingSong(s)}
                                onDelete={(s) => s.id && handleDeleteSong(s.id)}
                              />
                            </motion.div>
                          ))}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40">
                          <div className="mb-4 rounded-full bg-slate-100 dark:bg-slate-900 p-5">
                            <Music2 className="h-9 w-9 text-slate-400 dark:text-slate-600" />
                          </div>
                          <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
                            {searchQuery ? 'No matching personal songs' : 'Your My Songs library is empty'}
                          </h3>
                          <p className="text-sm text-slate-500 mt-1.5 max-w-md">
                            {searchQuery
                              ? 'Try adjusting your search keywords or clear the filter.'
                              : 'Add your own worship lyrics, or browse External Songbook and click "Save to My Songs" on any song you want to keep here.'}
                          </p>
                          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                            <Button
                              onClick={handleAddClick}
                              className="gap-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl cursor-pointer"
                            >
                              <Plus className="h-4 w-4" /> Add Song Lyrics
                            </Button>
                            {!searchQuery && (
                              <Button
                                variant="outline"
                                onClick={() => setActiveTab('discover')}
                                className="gap-2 rounded-xl border-slate-200 dark:border-slate-700 cursor-pointer"
                              >
                                <Globe className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                                <span>Browse External Songbook</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    ) : activeTab === 'discover' ? (
                      <DiscoverSongs
                        onPresentSong={handlePresentExternalSong}
                        onSaveToMySongs={handleSaveExternalToMySongs}
                        savedSourceIds={savedSourceIds}
                        savingSourceId={savingSourceId}
                        isDarkMode={isDarkMode}
                      />
                    ) : activeTab === 'bible' ? (
                      <BibleReader />
                    ) : (
                      <PromiseVerseManager
                        user={user}
                        canvasTheme={isDarkMode ? 'dark' : 'light'}
                        premiumStatus={premiumStatus}
                        isLoadingPremium={isLoadingPremium}
                        checkoutReturnNotice={checkoutReturnNotice}
                        onLogin={handleLogin}
                        onRefreshPremium={refreshPremiumStatus}
                        onOpenAccountSettings={() => {
                          setSettingsInitialView('main');
                          setIsSettingsOpen(true);
                        }}
                        onPresentVerse={(verse, allSlides, startIndex) => {
                          presenterManager.presentPromiseVerse(verse, true, allSlides, startIndex ?? 0);
                        }}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </section>

              {/* Sections 2-8: Live Presentation Feature, Management Bento, Typography & Themes, Workflow, Audiences, FAQ, Final CTA */}
              <LandingSections
                onOpenStudio={() => handleOpenStudio(presenterSong?.id || selectedSong?.id)}
                onNavigateTab={(tab) => {
                  setActiveTab(tab);
                  const el = document.getElementById('workspace');
                  el?.scrollIntoView({ behavior: 'smooth' });
                }}
                onNavigatePath={navigateToPath}
                onAddSong={handleAddClick}
              />
            </>
          )}
        </main>

        <Footer
          onNavigateTab={(tab) => {
            setActiveTab(tab);
            if (currentPath !== '/') {
              navigateToHome();
            } else {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          onNavigatePath={navigateToPath}
          onOpenStudio={() => handleOpenStudio(presenterSong?.id || selectedSong?.id)}
          onAddSong={handleAddClick}
          onOpenCopyright={() => {
            setSettingsInitialView('copyright');
            setIsSettingsOpen(true);
          }}
          onOpenSettings={() => {
            setSettingsInitialView('main');
            setIsSettingsOpen(true);
          }}
        />

        {/* Modals */}
        <LyricsModal
          song={selectedSong}
          isOpen={!!selectedSong}
          onClose={() => setSelectedSong(null)}
          onPresent={handlePresentSong}
          onEdit={(s) => {
            setSelectedSong(null);
            setEditingSong(s);
          }}
          onDelete={(s) => s.id && handleDeleteSong(s.id)}
          onSaveToMySongs={selectedSong?.isExternal ? handleSaveExternalToMySongs : undefined}
          isSavedInMySongs={Boolean(
            selectedSong && savedSourceIds.has(selectedSong.sourceSongId || selectedSong.id || '')
          )}
          isSavingToMySongs={Boolean(
            selectedSong && savingSourceId === (selectedSong.sourceSongId || selectedSong.id)
          )}
        />

        <SubmitSongDialog
          isOpen={isSubmitOpen}
          onClose={() => setIsSubmitOpen(false)}
          onSubmit={handleSubmitSong}
          suggestedSongNo={suggestedSongNo}
          songs={songs}
        />

        <EditSongDialog
          song={editingSong}
          isOpen={!!editingSong}
          onClose={() => setEditingSong(null)}
          onSave={handleUpdateSong}
          onDelete={handleDeleteSong}
        />

        <SettingsDialog
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          isDarkMode={isDarkMode}
          toggleDarkMode={() => setIsDarkMode(!isDarkMode)}
          isAdmin={isAdmin}
          initialView={settingsInitialView}
          premiumStatus={premiumStatus}
          onRefreshPremium={refreshPremiumStatus}
        />

        <ExternalCopyrightConsentDialog
          song={pendingExternalSong}
          isOpen={!!pendingExternalSong}
          onConfirm={(song) => {
            setPendingExternalSong(null);
            launchSongInControlCenter(song);
          }}
          onCancel={() => setPendingExternalSong(null)}
        />

        {/* Floating Action Button for Mobile */}
        <Button
          onClick={handleAddClick}
          aria-label="Add Song Lyrics"
          className="fixed bottom-6 right-6 h-14 w-14 rounded-full shadow-2xl sm:hidden bg-brand-600 hover:bg-brand-700 text-white"
          size="icon"
        >
          <Plus className="h-6 w-6" />
        </Button>
      </div>
    </ErrorBoundary>
  );
}
