import { useState, useEffect, useRef, ChangeEvent, DragEvent } from 'react';
import {
  Upload,
  Globe,
  Image as ImageIcon,
  Tv,
  Eye,
  Edit3,
  Trash2,
  Sparkles,
  Plus,
  X,
  Check,
  Calendar,
  BookOpen,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  ArrowRight,
  CreditCard,
  Play,
} from 'lucide-react';
import type { PromiseVerse } from '../types';
import type { PremiumStatusResponse } from '../lib/premiumLifecycle';
import { premiumService } from '../services/premiumService';
import { PromiseVerseUpgrade } from './PromiseVerseUpgrade';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface PromiseVerseManagerProps {
  user: any;
  canvasTheme: 'dark' | 'light';
  premiumStatus: PremiumStatusResponse | null;
  isLoadingPremium: boolean;
  checkoutReturnNotice?: boolean;
  onLogin: () => Promise<void> | void;
  onRefreshPremium: () => Promise<void>;
  onOpenAccountSettings?: () => void;
  onPresentVerse?: (
    verse: PromiseVerse,
    allSlides?: PromiseVerse[],
    startIndex?: number
  ) => void;
}

interface QueuedUploadItem {
  localId: string;
  title: string;
  reference: string;
  imageUrl: string;
}

function compressImage(
  file: File,
  maxWidth = 1920,
  maxHeight = 1080,
  quality = 0.84
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth || height > maxHeight) {
          if (width / height > maxWidth / maxHeight) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Failed to load image file'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function PromiseVerseManager({
  user,
  premiumStatus,
  isLoadingPremium,
  checkoutReturnNotice = false,
  onLogin,
  onRefreshPremium,
  onOpenAccountSettings,
  onPresentVerse,
}: PromiseVerseManagerProps) {
  const hasAccess = Boolean(user && premiumStatus?.hasAccess);

  const [verses, setVerses] = useState<PromiseVerse[]>([]);
  const [isLoadingGallery, setIsLoadingGallery] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [activeUploadTab, setActiveUploadTab] = useState<'upload' | 'web'>('upload');

  // Batch upload queue + shared metadata
  const [queuedUploads, setQueuedUploads] = useState<QueuedUploadItem[]>([]);
  const [sharedReference, setSharedReference] = useState('');
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  });
  const [webUrl, setWebUrl] = useState('');
  const [webTitle, setWebTitle] = useState('');
  const [dragActive, setDragActive] = useState(false);

  // Preview slideshow, edit & delete state
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [editingVerse, setEditingVerse] = useState<PromiseVerse | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editReference, setEditReference] = useState('');
  const [editMonth, setEditMonth] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchGallery = async () => {
    if (!hasAccess) {
      setVerses([]);
      return;
    }
    setIsLoadingGallery(true);
    setGalleryError(null);
    try {
      const list = await premiumService.listPromiseVerses();
      setVerses(list);
    } catch (err: any) {
      setGalleryError(err?.message || 'Unable to load Promise Verse gallery.');
    } finally {
      setIsLoadingGallery(false);
    }
  };

  useEffect(() => {
    if (hasAccess) {
      fetchGallery();
    } else {
      setVerses([]);
    }
  }, [hasAccess, user?.uid]);

  const processSelectedFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) =>
      ['image/jpeg', 'image/png', 'image/webp'].includes(f.type)
    );
    if (files.length === 0) {
      setGalleryError('Please select valid JPG, PNG, or WebP image files.');
      return;
    }

    setGalleryError(null);
    setIsSaving(true);
    try {
      const processed: QueuedUploadItem[] = [];
      for (const file of files.slice(0, 20 - queuedUploads.length)) {
        const dataUrl = await compressImage(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim();
        processed.push({
          localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: cleanName || `Promise Verse (${month})`,
          reference: sharedReference.trim(),
          imageUrl: dataUrl,
        });
      }
      setQueuedUploads((prev) => [...prev, ...processed].slice(0, 20));
    } catch {
      setGalleryError('Failed to process one or more selected images.');
    } finally {
      setIsSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await processSelectedFiles(e.target.files);
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    setDragActive(false);
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processSelectedFiles(e.dataTransfer.files);
    }
  };

  const handleSaveVerses = async () => {
    setGalleryError(null);
    const items =
      activeUploadTab === 'upload'
        ? queuedUploads.map((item) => ({
            title: item.title.trim() || `Promise Verse (${month})`,
            reference: (item.reference || sharedReference).trim(),
            month: month.trim(),
            imageUrl: item.imageUrl,
          }))
        : webUrl.trim()
          ? [
              {
                title: webTitle.trim() || `Promise Verse (${month})`,
                reference: sharedReference.trim(),
                month: month.trim(),
                imageUrl: webUrl.trim(),
              },
            ]
          : [];

    if (items.length === 0) {
      setGalleryError('Please add at least one Promise Verse image or valid HTTPS URL.');
      return;
    }

    try {
      setIsSaving(true);
      const updated = await premiumService.createPromiseVerses(items);
      setVerses(updated);
      setQueuedUploads([]);
      setSharedReference('');
      setWebUrl('');
      setWebTitle('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: any) {
      setGalleryError(err?.message || 'Unable to save Promise Verse images.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleMoveCard = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= verses.length || reordering) return;
    const next = [...verses];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setVerses(next);

    const orderedIds = next.map((v) => v.id).filter((id): id is string => Boolean(id));
    if (orderedIds.length === 0) return;

    setReordering(true);
    try {
      const persisted = await premiumService.reorderPromiseVerses(orderedIds);
      setVerses(persisted);
    } catch (err: any) {
      setGalleryError(err?.message || 'Failed to save new gallery order.');
      await fetchGallery();
    } finally {
      setReordering(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      setDeletingId(id);
      setGalleryError(null);
      const updated = await premiumService.deletePromiseVerse(id);
      setVerses(updated);
      setConfirmDeleteId(null);
    } catch (err: any) {
      setGalleryError(err?.message || 'Failed to delete Promise Verse.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleUpdate = async () => {
    if (!editingVerse?.id) return;
    try {
      setGalleryError(null);
      const updated = await premiumService.updatePromiseVerse({
        id: editingVerse.id,
        title: editTitle.trim(),
        reference: editReference.trim(),
        month: editMonth.trim(),
      });
      setVerses(updated);
      setEditingVerse(null);
    } catch (err: any) {
      setGalleryError(err?.message || 'Failed to update Promise Verse info.');
    }
  };

  if (isLoadingPremium) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-500">
        <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
        <p className="text-sm font-medium">Checking Promise Verse Premium access...</p>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <PromiseVerseUpgrade
        user={user}
        status={premiumStatus}
        checkoutReturnNotice={checkoutReturnNotice}
        onLogin={onLogin}
        onRefreshStatus={onRefreshPremium}
        onOpenManageAccount={onOpenAccountSettings}
      />
    );
  }

  const activePreviewVerse =
    previewIndex !== null && verses[previewIndex] ? verses[previewIndex] : null;

  return (
    <div className="w-full space-y-6 select-none font-sans">
      {/* Premium Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-slate-950 p-6 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="h-5 w-5 text-amber-500" />
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Promise Verse Presentation Gallery
            </h2>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              · {premiumStatus?.subscription?.billingPlan === 'annual' ? 'Annual' : 'Monthly'} Premium
            </span>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Upload multiple promise verse wallpapers, reorder your gallery, and present as a full-screen slideshow on church TVs.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          {verses.length > 0 && onPresentVerse && (
            <Button
              type="button"
              onClick={() => onPresentVerse(verses[0], verses, 0)}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl h-10 px-4 gap-2 text-xs shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Present Slideshow ({verses.length})</span>
            </Button>
          )}
          {onOpenAccountSettings && (
            <Button
              type="button"
              variant="outline"
              onClick={onOpenAccountSettings}
              className="rounded-xl h-10 px-3.5 text-xs font-semibold border-slate-200 dark:border-slate-800 gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />
              <span>Subscription &amp; Team</span>
            </Button>
          )}
        </div>
      </div>

      {galleryError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
        >
          <span>{galleryError}</span>
          <button
            type="button"
            onClick={() => setGalleryError(null)}
            className="text-rose-600 dark:text-rose-300 hover:opacity-75 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Upload / Multi-Image Batch Section */}
      <Card className="bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden">
        <CardHeader className="border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-brand-500" />
              Upload Promise Verse Images
            </CardTitle>
            <div className="flex bg-slate-200 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveUploadTab('upload')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  activeUploadTab === 'upload'
                    ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Upload className="h-3.5 w-3.5 inline mr-1.5" />
                Multiple Images
              </button>
              <button
                type="button"
                onClick={() => setActiveUploadTab('web')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  activeUploadTab === 'web'
                    ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Globe className="h-3.5 w-3.5 inline mr-1.5" />
                Image Web URL
              </button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-6 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 flex flex-col gap-3">
              {activeUploadTab === 'upload' ? (
                <>
                  <div
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`min-h-[180px] rounded-2xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-all ${
                      dragActive
                        ? 'border-brand-500 bg-brand-500/10'
                        : queuedUploads.length > 0
                          ? 'border-emerald-500/50 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-slate-300 dark:border-slate-800 hover:border-brand-400 bg-slate-50 dark:bg-slate-900/40'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={handleFileChange}
                    />
                    <div className="space-y-2">
                      <div className="w-11 h-11 rounded-2xl bg-brand-500/10 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400 flex items-center justify-center mx-auto">
                        <ImageIcon className="h-5 w-5" />
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Click or drag multiple promise verse images here
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Select up to 20 JPG, PNG, or WebP images at once
                      </p>
                    </div>
                  </div>

                  {queuedUploads.length > 0 && (
                    <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                      {queuedUploads.map((item, idx) => (
                        <div
                          key={item.localId}
                          className="flex items-center gap-3 p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60"
                        >
                          <img
                            src={item.imageUrl}
                            alt={item.title}
                            className="w-16 h-10 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                          />
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) =>
                              setQueuedUploads((prev) =>
                                prev.map((q, i) =>
                                  i === idx ? { ...q, title: e.target.value } : q
                                )
                              )
                            }
                            placeholder="Slide title"
                            className="flex-1 min-w-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setQueuedUploads((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove queued image"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="flex-1 space-y-3 bg-slate-50 dark:bg-slate-900/40 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col justify-center">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                    Slide Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Monthly Promise Verse"
                    value={webTitle}
                    onChange={(e) => setWebTitle(e.target.value)}
                    className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                  />
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                    HTTPS Image URL
                  </label>
                  <input
                    type="url"
                    placeholder="https://example.com/verse-wallpaper.jpg"
                    value={webUrl}
                    onChange={(e) => setWebUrl(e.target.value)}
                    className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                  />
                </div>
              )}
            </div>

            <div className="lg:col-span-6 space-y-4 flex flex-col justify-between">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                    Scripture Reference (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Isaiah 40:31"
                    value={sharedReference}
                    onChange={(e) => setSharedReference(e.target.value)}
                    className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                    Month / Series
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. November 2026"
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                    className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3 flex-wrap">
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {activeUploadTab === 'upload'
                    ? `${queuedUploads.length} image${queuedUploads.length === 1 ? '' : 's'} queued`
                    : 'Direct image link'}
                </span>
                <Button
                  type="button"
                  onClick={handleSaveVerses}
                  disabled={
                    isSaving ||
                    (activeUploadTab === 'upload' ? queuedUploads.length === 0 : !webUrl.trim())
                  }
                  className="bg-brand-600 hover:bg-brand-700 text-white rounded-xl h-11 px-6 font-semibold gap-2 cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Saving to Workspace...
                    </>
                  ) : (
                    <>
                      <Check className="h-4 w-4" /> Save to Gallery
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Gallery Grid with Reorder + Preview + Slideshow */}
      <div className="space-y-4">
        <div className="flex justify-between items-center gap-3 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="h-5 w-5 text-brand-500" />
              Saved Promise Verse Slides ({verses.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reorder slides using the arrow buttons or launch any image into the full-screen church slideshow.
            </p>
          </div>
          {reordering && (
            <span className="text-xs text-brand-600 dark:text-brand-400 inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving order...
            </span>
          )}
        </div>

        {isLoadingGallery ? (
          <div className="flex justify-center items-center py-16 text-slate-500 gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
            <span className="text-sm">Loading Promise Verse gallery...</span>
          </div>
        ) : verses.length === 0 ? (
          <div className="text-center py-16 bg-white dark:bg-slate-950 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto">
              <ImageIcon className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                No Promise Verses Saved Yet
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Upload one or multiple promise verse images above to build your church’s reusable slideshow gallery.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {verses.map((verse, idx) => (
              <Card
                key={verse.id || idx}
                className="bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm hover:shadow-md transition-all duration-200 group flex flex-col justify-between"
              >
                <div className="relative aspect-video bg-slate-900 overflow-hidden">
                  <img
                    src={verse.imageUrl}
                    alt={verse.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-black/35" />

                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded-md bg-black/65 text-white font-mono text-[11px] tabular-nums">
                      Slide {idx + 1}
                    </span>
                    {verse.month && (
                      <span className="px-2 py-0.5 rounded-md bg-black/65 text-amber-300 text-[11px] truncate max-w-[160px]">
                        {verse.month}
                      </span>
                    )}
                  </div>

                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <h4 className="text-sm font-bold drop-shadow-md truncate">{verse.title}</h4>
                    {verse.reference && (
                      <p className="text-xs text-amber-300 font-medium truncate flex items-center gap-1">
                        <BookOpen className="h-3 w-3 inline" /> {verse.reference}
                      </p>
                    )}
                  </div>
                </div>

                <CardContent className="p-4 bg-slate-50/50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                  {verse.id && confirmDeleteId === verse.id ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                        Delete slide?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={deletingId === verse.id}
                          onClick={() => verse.id && handleDelete(verse.id)}
                          className="h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                        >
                          {deletingId === verse.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            'Delete'
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={deletingId === verse.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-9 px-3 rounded-xl text-xs cursor-pointer"
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1.5">
                      <Button
                        type="button"
                        onClick={() => onPresentVerse?.(verse, verses, idx)}
                        className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs h-9 gap-1.5 cursor-pointer"
                      >
                        <Tv className="h-3.5 w-3.5" /> Present
                      </Button>

                      <div className="flex gap-1">
                        <Button
                          type="button"
                          onClick={() => handleMoveCard(idx, -1)}
                          disabled={idx === 0 || reordering}
                          variant="outline"
                          size="icon"
                          className="h-9 w-8 rounded-xl border-slate-200 dark:border-slate-800 cursor-pointer disabled:opacity-40"
                          title="Move earlier"
                          aria-label={`Move ${verse.title} earlier`}
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          onClick={() => handleMoveCard(idx, 1)}
                          disabled={idx === verses.length - 1 || reordering}
                          variant="outline"
                          size="icon"
                          className="h-9 w-8 rounded-xl border-slate-200 dark:border-slate-800 cursor-pointer disabled:opacity-40"
                          title="Move later"
                          aria-label={`Move ${verse.title} later`}
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          onClick={() => setPreviewIndex(idx)}
                          variant="outline"
                          size="icon"
                          className="h-9 w-8 rounded-xl border-slate-200 dark:border-slate-800 cursor-pointer"
                          title="Preview slide"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          onClick={() => {
                            setEditingVerse(verse);
                            setEditTitle(verse.title);
                            setEditReference(verse.reference || '');
                            setEditMonth(verse.month || '');
                          }}
                          variant="outline"
                          size="icon"
                          className="h-9 w-8 rounded-xl border-slate-200 dark:border-slate-800 cursor-pointer"
                          title="Edit info"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          onClick={() => verse.id && setConfirmDeleteId(verse.id)}
                          variant="outline"
                          size="icon"
                          className="h-9 w-8 rounded-xl border-slate-200 dark:border-slate-800 hover:bg-rose-500/10 text-rose-500 cursor-pointer"
                          title="Delete slide"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Preview Slideshow Dialog with Next / Previous Navigation */}
      <Dialog open={previewIndex !== null} onOpenChange={() => setPreviewIndex(null)}>
        <DialogContent className="max-w-4xl p-0 overflow-hidden bg-slate-950 border-slate-800 text-white rounded-3xl">
          {activePreviewVerse && previewIndex !== null && (
            <div className="relative flex flex-col">
              <div className="relative aspect-video w-full bg-black flex items-center justify-center">
                <img
                  src={activePreviewVerse.imageUrl}
                  alt={activePreviewVerse.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[75vh] w-full object-contain"
                />
              </div>
              <div className="p-5 flex flex-wrap justify-between items-center gap-3 bg-slate-900 border-t border-slate-800">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">
                    {activePreviewVerse.title}
                  </h3>
                  <p className="text-xs text-amber-400 tabular-nums">
                    Slide {previewIndex + 1} of {verses.length}
                    {activePreviewVerse.reference ? ` · ${activePreviewVerse.reference}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={previewIndex <= 0}
                    onClick={() => setPreviewIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))}
                    className="border-slate-700 text-slate-200 hover:bg-slate-800 rounded-xl text-xs gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={previewIndex >= verses.length - 1}
                    onClick={() =>
                      setPreviewIndex((prev) =>
                        prev !== null && prev < verses.length - 1 ? prev + 1 : prev
                      )
                    }
                    className="border-slate-700 text-slate-200 hover:bg-slate-800 rounded-xl text-xs gap-1 cursor-pointer"
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      onPresentVerse?.(activePreviewVerse, verses, previewIndex);
                      setPreviewIndex(null);
                    }}
                    className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs gap-1.5 cursor-pointer"
                  >
                    <Tv className="h-4 w-4" /> Present Live
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Metadata Dialog */}
      <Dialog open={!!editingVerse} onOpenChange={() => setEditingVerse(null)}>
        <DialogContent className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-slate-900 dark:text-white">
              Edit Promise Verse Info
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Update the slide title, scripture reference, or month tag.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Title
              </label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Scripture Reference
              </label>
              <input
                type="text"
                value={editReference}
                onChange={(e) => setEditReference(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Month / Series
              </label>
              <input
                type="text"
                value={editMonth}
                onChange={(e) => setEditMonth(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              onClick={() => setEditingVerse(null)}
              variant="outline"
              className="rounded-xl text-xs cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleUpdate}
              className="bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-semibold cursor-pointer"
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
