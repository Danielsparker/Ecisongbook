/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo } from 'react';
import { useAuthState } from 'react-firebase-hooks/auth';
import { collection, query, orderBy, onSnapshot, addDoc, updateDoc, deleteDoc, serverTimestamp, doc, getDoc } from 'firebase/firestore';
import { motion, AnimatePresence } from 'motion/react';
import { Music2, Loader2, Plus, BookOpen, Sparkles, Globe } from 'lucide-react';
import PremiumReturn from "./components/PremiumReturn";

import { auth, db, loginWithGoogle, logout, handleFirestoreError, OperationType } from './lib/firebase';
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
import { ExternalCopyrightConsentDialog, hasAcknowledgedExternalCopyright } from './components/CopyrightNotice';
import { Footer } from './components/Footer';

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

  const [user, loading] = useAuthState(auth);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [songs, setSongs] = useState<Song[]>(() => {
    try {
      const cached = localStorage.getItem('eci_cached_songs');
      if (!cached) return [];
      const parsed = JSON.parse(cached);
      return Array.isArray(parsed) ? parsed.filter((s): s is Song => Boolean(s && typeof s === 'object')) : [];
    } catch (e) {
      return [];
    }
  });
  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [externalSongs, setExternalSongs] = useState<Song[]>(loadSessionExternalSongs);
  const [presenterSong, setPresenterSong] = useState<Song | null>(null);
  const [activeTab, setActiveTab] = useState<'songs' | 'discover' | 'bible' | 'promiseVerse'>('songs');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [editingSong, setEditingSong] = useState<Song | null>(null);
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialView, setSettingsInitialView] = useState<'main' | 'contributors' | 'copyright'>('main');
  const [pendingExternalSong, setPendingExternalSong] = useState<Song | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(() => {
    try {
      return !localStorage.getItem('eci_cached_songs');
    } catch (e) {
      return true;
    }
  });
  const [isLoggingIn, setIsLoggingIn] = useState(false);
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
    return userRole === 'admin';
  }, [userRole]);

  const canSubmit = useMemo(() => {
    if (publicSubmissions) return true;
    if (!user) return false;
    return isAdmin || userRole === 'contributor' || userRole === 'viewer';
  }, [publicSubmissions, isAdmin, userRole, user]);

  const handleAddClick = () => {
    if (!canSubmit) {
      alert("Submissions are currently restricted to authorized contributors. Please contact the administrator for access.");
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
    } catch (e) {}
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

  const handleUpdateSong = async (songId: string, updatedData: { title: string; songNo: number; genre: string; lyrics: string }) => {
    try {
      const songRef = doc(db, 'songs', songId);
      const existingSong = songs.find(s => s.id === songId);
      await updateDoc(songRef, {
        ...updatedData,
        updatedAt: serverTimestamp(),
        ...(existingSong?.createdAt ? { createdAt: existingSong.createdAt } : {}),
        ...(existingSong?.submittedBy ? { submittedBy: existingSong.submittedBy } : { submittedBy: user?.uid || "anonymous" })
      });
      if (selectedSong?.id === songId) {
        setSelectedSong(prev => prev ? { ...prev, ...updatedData } : null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `songs/${songId}`);
    }
  };

  const handleDeleteSong = async (songId: string) => {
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

  useEffect(() => {
    if (user) {
      const userRef = doc(db, 'users', user.uid);
      const unsubscribeUser = onSnapshot(userRef, (doc) => {
        if (doc.exists()) {
          setUserRole(doc.data().role);
        }
      });
      return () => unsubscribeUser();
    } else {
      setUserRole(null);
    }
  }, [user]);

  useEffect(() => {
    // Songs Listener
    const qSongs = query(collection(db, 'songs'), orderBy('createdAt', 'desc'));
    const unsubscribeSongs = onSnapshot(qSongs, (snapshot) => {
      console.log(`Received songs snapshot: ${snapshot.size} songs`);
      const songsData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Song[];
      setSongs(songsData);
      try {
        localStorage.setItem('eci_cached_songs', JSON.stringify(songsData));
      } catch (e) {}
      setIsInitialLoading(false);
    }, (err) => {
      console.error("Firestore songs fetch error:", err);
      setIsInitialLoading(false);
      try {
        handleFirestoreError(err, OperationType.LIST, 'songs');
      } catch {
        // Logged structured Firestore error without crashing the UI listener
      }
    });

    // Listen to global settings
    const settingsUnsubscribe = onSnapshot(doc(db, 'config', 'global'), (doc) => {
      if (doc.exists()) {
        setPublicSubmissions(doc.data().publicSubmissions ?? true);
      }
    });

    return () => {
      unsubscribeSongs();
      settingsUnsubscribe();
    };
  }, []);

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
    if (!canSubmit) {
      alert("Submissions are currently restricted to authorized contributors.");
      return;
    }
    
    try {
      await addDoc(collection(db, 'songs'), {
        ...songData,
        submittedBy: user?.uid || "anonymous",
        createdAt: serverTimestamp()
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'songs');
    }
  };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    try {
      await loginWithGoogle();
    } catch (err: any) {
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Listen to popstate so browser Back/Forward smoothly enters or exits Control Center
  useEffect(() => {
    const handlePopState = () => {
      const next = getUrlModeParams();
      setIsPresenterControlMode(next.isControl);
      setIsStudioOpen(next.isControl);
      setUrlSongId(next.songId);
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

  const navigateToHome = () => {
    setIsStudioOpen(false);
    setIsPresenterControlMode(false);
    setPresenterSong(null);
    setUrlSongId(null);
    try {
      if (window.location.search.includes('mode=') || window.location.search.includes('songId=')) {
        const url = new URL(window.location.href);
        url.searchParams.delete('mode');
        url.searchParams.delete('songId');
        const newSearch = url.searchParams.toString();
        window.history.pushState({}, '', url.pathname + (newSearch ? `?${newSearch}` : ''));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {}
  };

  if (window.location.pathname === "/premium/return") {
    return <PremiumReturn />;
  }

  if (isPresentationMode) {
    return <PresentationWindow />;
  }

  if (isPresenterControlMode || isStudioOpen) {
    const mergedExternal = presenterSong?.isExternal
      ? [presenterSong, ...externalSongs.filter(s => s.id !== presenterSong.id)]
      : externalSongs;
    const allPresenterSongs = [...mergedExternal, ...songs];
    const initialPresenterSong =
      presenterSong ||
      (urlSongId ? allPresenterSongs.find(s => s.id === urlSongId) : undefined) ||
      selectedSong ||
      allPresenterSongs[0] ||
      null;

    return (
      <PresenterControl 
        songs={allPresenterSongs} 
        initialActiveSong={initialPresenterSong}
        onGoHome={navigateToHome}
        onExit={() => {
          navigateToHome();
          try {
            window.close();
          } catch (e) {}
        }} 
        isDarkMode={isDarkMode}
        canvasTheme={canvasTheme}
        onToggleCanvasTheme={(theme) => {
          setCanvasTheme(theme);
          try {
            localStorage.setItem('eci_canvas_theme', theme);
          } catch {}
        }}
      />
    );
  }

  if (loading && isInitialLoading) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-brand-600" />
          <p className="text-sm font-medium text-slate-500">Loading ECI Song Book...</p>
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
      url.searchParams.set('mode', 'control');
      if (songId) {
        url.searchParams.set('songId', songId);
      }
      window.history.pushState({}, '', url.toString());
    } catch (e) {}
  };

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
          canSubmit={canSubmit}
          isLoggingIn={isLoggingIn}
        />

        <main className="container mx-auto px-4 py-12 flex-1">
          {/* Hero Section */}
          <section className="mb-16 text-center">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
            >
              <h1 className="mb-4 text-3xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-6xl font-serif">
                Every <span className="text-brand-600 italic">{activeTab === 'songs' ? 'Song' : activeTab === 'discover' ? 'Catalogue' : 'Verse'}</span> Has a Story.
              </h1>
              <p className="mx-auto mb-10 max-w-2xl text-lg text-slate-500 dark:text-slate-400">
                {activeTab === 'songs' 
                  ? 'Explore thousands of lyrics, submit your own favorites, and download them as beautiful PDF or PPT presentations.'
                  : activeTab === 'discover'
                  ? 'Discover over 16,000+ Tamil Christian songs from Tamil Christian World, preview lyrics & chords, and present live.'
                  : activeTab === 'bible'
                  ? 'Read, search, and present Tamil and English Scripture verses seamlessly during worship.'
                  : 'Browse and project monthly promise verse wallpapers directly onto your church screen.'}
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.2, duration: 0.5 }}
              className="flex flex-col items-center gap-8"
            >
              {/* Tab Switcher */}
              <div className="flex p-1 bg-slate-100 dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-inner flex-wrap justify-center gap-1">
                <button
                  onClick={() => setActiveTab('songs')}
                  className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 ${
                    activeTab === 'songs' ? 'text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-300'
                  }`}
                >
                  {activeTab === 'songs' && (
                    <motion.div
                      layoutId="active-tab"
                      className="absolute inset-0 bg-brand-600 rounded-xl shadow-lg shadow-brand-500/20"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                  <Music2 className={`relative z-10 h-4 w-4 ${activeTab === 'songs' ? 'animate-pulse' : ''}`} />
                  <span className="relative z-10">My Songbook</span>
                </button>

                <button
                  onClick={() => setActiveTab('discover')}
                  className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 ${
                    activeTab === 'discover' ? 'text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-300'
                  }`}
                >
                  {activeTab === 'discover' && (
                    <motion.div
                      layoutId="active-tab"
                      className="absolute inset-0 bg-purple-600 rounded-xl shadow-lg shadow-purple-500/20"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                  <Globe className={`relative z-10 h-4 w-4 ${activeTab === 'discover' ? 'animate-pulse' : ''}`} />
                  <span className="relative z-10">Discover (16K+)</span>
                </button>

                <button
                  onClick={() => setActiveTab('bible')}
                  className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 ${
                    activeTab === 'bible' ? 'text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-300'
                  }`}
                >
                  {activeTab === 'bible' && (
                    <motion.div
                      layoutId="active-tab"
                      className="absolute inset-0 bg-brand-600 rounded-xl shadow-lg shadow-brand-500/20"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                  <BookOpen className={`relative z-10 h-4 w-4 ${activeTab === 'bible' ? 'animate-pulse' : ''}`} />
                  <span className="relative z-10">Bible</span>
                </button>

                <button
                  onClick={() => setActiveTab('promiseVerse')}
                  className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 ${
                    activeTab === 'promiseVerse' ? 'text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-300'
                  }`}
                >
                  {activeTab === 'promiseVerse' && (
                    <motion.div
                      layoutId="active-tab"
                      className="absolute inset-0 bg-amber-500 rounded-xl shadow-lg shadow-amber-500/20"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                  <Sparkles className={`relative z-10 h-4 w-4 ${activeTab === 'promiseVerse' ? 'animate-pulse text-slate-950' : ''}`} />
                  <span className="relative z-10">Promise Verse</span>
                </button>
              </div>

              {activeTab !== 'discover' && (
                <SongSearch 
                  value={searchQuery} 
                  onChange={setSearchQuery} 
                  placeholder={activeTab === 'songs' ? "Search for songs, numbers or genre..." : "Browse Bible Chapters..."}
                />
              )}
            </motion.div>
          </section>

          {/* Grid Section */}
          <section>
            {activeTab !== 'discover' && (
              <div className="mb-8 flex items-center justify-between">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {searchQuery ? 'Search Results' : (activeTab === 'songs' ? 'Recent Songs' : activeTab === 'bible' ? 'Bible Database' : 'Promise Verse Wallpapers')}
                </h2>
                {(activeTab === 'songs' || activeTab === 'promiseVerse') && (
                  <span className="text-sm text-slate-500">
                    {activeTab === 'songs' ? `${filteredSongs.length} songs` : 'Monthly Wallpapers'}
                  </span>
                )}
              </div>
            )}

            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.3 }}
              >
                {activeTab === 'songs' ? (
                  filteredSongs.length > 0 ? (
                    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {filteredSongs.map((song) => (
                        <motion.div
                          key={song.id}
                          layout
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.9 }}
                          transition={{ duration: 0.2 }}
                        >
                          <SongCard 
                            song={song} 
                            onView={setSelectedSong} 
                            onPresent={handlePresentSong} 
                            onEdit={(s) => setEditingSong(s)}
                            onDelete={(s) => handleDeleteSong(s.id)}
                          />
                        </motion.div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                      <div className="mb-4 rounded-full bg-slate-100 dark:bg-slate-900 p-6">
                        <Music2 className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                      </div>
                      <h3 className="text-xl font-semibold text-slate-900 dark:text-white">No songs found</h3>
                      <p className="text-slate-500">Try adjusting your search or be the first to submit this song!</p>
                      <Button 
                        onClick={handleAddClick} 
                        className="mt-6 gap-2 bg-brand-600"
                      >
                        <Plus className="h-4 w-4" /> Submit Lyrics
                      </Button>
                    </div>
                  )
                ) : activeTab === 'discover' ? (
                  <DiscoverSongs 
                    onPresentSong={handlePresentExternalSong} 
                    isDarkMode={isDarkMode} 
                  />
                ) : activeTab === 'bible' ? (
                  <BibleReader />
                ) : (
                  <PromiseVerseManager 
                    user={user} 
                    canvasTheme={isDarkMode ? 'dark' : 'light'} 
                    onPresentVerse={(verse) => {
                      presenterManager.presentPromiseVerse(verse, true);
                    }}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </section>
        </main>

        <Footer
          onNavigateTab={(tab) => {
            setActiveTab(tab);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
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
          onDelete={(s) => handleDeleteSong(s.id)}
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
          className="fixed bottom-6 right-6 h-14 w-14 rounded-full shadow-2xl sm:hidden bg-brand-600"
          size="icon"
        >
          <Plus className="h-6 w-6" />
        </Button>
      </div>
    </ErrorBoundary>
  );
}


