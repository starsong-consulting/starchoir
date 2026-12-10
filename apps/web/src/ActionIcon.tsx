import React from 'react';
import {
  Archive, ArrowLeft, ArrowRightLeft, ArrowUp, Brush, Check, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleStop, Clock,
  ClipboardPaste, Columns2, Copy, CopyCheck, Download, Ellipsis, Eraser, ExternalLink, FileCode2, Filter, FolderOpen, Gauge, GitBranch, Bot, History,
  Info, LifeBuoy, Link, LogOut, Maximize2, Minimize2, Network, PanelRightClose, PanelsTopLeft, Paperclip, PowerOff, RefreshCw, Reply, RotateCcw,
  GripVertical, Plus, Search, Server, Settings, Tag, ShieldEllipsis, ShieldOff, SlidersHorizontal, Terminal, Trash2, TriangleAlert, Unplug, Workflow, X, type LucideIcon,
  AppWindow, Box, ChevronLeft, ChevronUp, File, FileArchive, FileAudio, FileImage, FileText, FileVideo, Folder, FolderUp, LayoutGrid, List, Minus, ZoomIn, ZoomOut,
} from 'lucide-react';
import { ArrowRight, ArrowRightFromLine, Brain, CornerDownLeft, CornerDownRight, CornerUpRight, Circle, CircleDot, FastForward, Pin, Star } from 'lucide-react';
import { SquareKanban } from 'lucide-react';
import { Route, AppWindowMac, ArrowDown, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, SquarePlus } from 'lucide-react';
import { AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, Layers, PanelBottom, PanelLeft, Rows2 } from 'lucide-react';
import { ArchiveRestore, ArrowDownToLine, MessageCircleQuestion, FoldVertical, Repeat, Undo2 } from 'lucide-react';
import { Bell, CircleUserRound, EllipsisVertical, FolderTree, Keyboard, KeyRound, LayoutTemplate, Palette, PanelRight, Pause, Pencil, PictureInPicture2, Play, Rewind, StepForward, SquareArrowOutUpRight } from 'lucide-react';

/** Each name has its own glyph and each glyph means one thing; add a name rather than reuse an icon. */
export type ActionIconName = 'search' | 'background' | 'dispatcher' | 'commands' | 'attach' | 'files' | 'stop' | 'send' | 'settings' | 'workspace-settings' | 'recovery' | 'logout'
  | 'close' | 'download' | 'copy' | 'paste' | 'copied' | 'markdown' | 'jump' | 'redirect' | 'filter' | 'clear' | 'compact' | 'reload' | 'restart'
  | 'scheduled' | 'clean' | 'detach' | 'power' | 'move' | 'back' | 'workflow' | 'delete' | 'expand' | 'restore' | 'open' | 'usage'
  | 'branch' | 'copy-path' | 'reply' | 'rewind' | 'dock' | 'undock' | 'remote' | 'harness' | 'machine' | 'more' | 'check' | 'chevron-down'
  | 'chevron-right' | 'yolo' | 'approval' | 'info' | 'warning' | 'error' | 'success'
  | 'new' | 'label' | 'drag' | 'details' | 'profile' | 'actions' | 'rename' | 'appearance' | 'notifications' | 'shortcuts'
  | 'projects' | 'templates' | 'providers' | 'miniplayer' | 'restore-player' | 'play-media' | 'pause-media' | 'forward-media' | 'rewind-media'
  | 'thinking' | 'delivery-prompt' | 'delivery-steer' | 'delivery-follow-up' | 'auto-mode' | 'pin' | 'favorite' | 'task-pending' | 'task-active'
  | 'chevron-left' | 'chevron-up' | 'minimize' | 'previews' | 'zoom-in' | 'zoom-out' | 'grid' | 'list' | 'parent-folder'
  | 'open-work' | 'split-pane' | 'archive' | 'unarchive' | 'resend' | 'recall' | 'file' | 'file-text' | 'file-image' | 'file-video' | 'file-audio' | 'file-archive' | 'file-model' | 'folder' | 'copy-link'
  | 'layout-equal-columns' | 'layout-equal-rows' | 'layout-columns' | 'layout-rows' | 'layout-grid' | 'layout-tabs' | 'layout-family-right' | 'layout-family-below'
  | 'open-tab' | 'open-split-left' | 'open-split-right' | 'open-split-above' | 'open-split-below' | 'open-window' | 'move-tab-left' | 'move-tab-right' | 'move-tab-above' | 'move-tab-below';

const icons: Record<ActionIconName, LucideIcon> = {
  commands: Terminal,
  'open-work': SquareKanban,
  'split-pane': Columns2,
  resend: Repeat,
  recall: Undo2,
  attach: Paperclip,
  files: FolderOpen,
  stop: CircleStop,
  send: ArrowUp,
  settings: Settings,
  'workspace-settings': SlidersHorizontal,
  recovery: LifeBuoy,
  logout: LogOut,
  close: X,
  download: Download,
  copy: Copy,
  paste: ClipboardPaste,
  copied: CopyCheck,
  markdown: FileCode2,
  // Search reads as the sidebar's history search; Jump switches sessions.
  jump: ArrowRightFromLine,
  search: Search,
  background: ArrowDownToLine,
  dispatcher: MessageCircleQuestion,
  redirect: CornerUpRight,
  filter: Filter,
  clear: Eraser,
  compact: FoldVertical,
  archive: Archive,
  unarchive: ArchiveRestore,
  reload: RefreshCw,
  restart: RotateCcw,
  scheduled: Clock,
  clean: Brush,
  detach: Unplug,
  power: PowerOff,
  move: ArrowRightLeft,
  back: ArrowLeft,
  workflow: Workflow,
  delete: Trash2,
  dock: PanelRightClose,
  undock: PanelsTopLeft,
  expand: Maximize2,
  restore: Minimize2,
  open: ExternalLink,
  usage: Gauge,
  branch: GitBranch,
  reply: Reply,
  rewind: History,
  'copy-path': Route,
  'copy-link': Link,
  'layout-equal-columns': AlignHorizontalDistributeCenter,
  'layout-equal-rows': AlignVerticalDistributeCenter,
  'layout-columns': Columns2,
  'layout-rows': Rows2,
  'layout-grid': LayoutGrid,
  'layout-tabs': Layers,
  'layout-family-right': PanelLeft,
  'layout-family-below': PanelBottom,
  'open-tab': SquarePlus,
  'open-split-left': BetweenVerticalStart,
  'open-split-right': BetweenVerticalEnd,
  'open-split-above': BetweenHorizontalStart,
  'open-split-below': BetweenHorizontalEnd,
  'open-window': AppWindowMac,
  'move-tab-left': ArrowLeft,
  'move-tab-right': ArrowRight,
  'move-tab-above': ArrowUp,
  'move-tab-below': ArrowDown,
  remote: Network,
  harness: Bot,
  machine: Server,
  more: Ellipsis,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  yolo: ShieldOff,
  approval: ShieldEllipsis,
  thinking: Brain,
  'delivery-prompt': CornerDownLeft,
  'delivery-steer': ArrowRight,
  'delivery-follow-up': CornerDownRight,
  'auto-mode': FastForward,
  pin: Pin,
  favorite: Star,
  'task-pending': Circle,
  'task-active': CircleDot,
  info: Info,
  warning: TriangleAlert,
  error: CircleAlert,
  success: CircleCheck,
  new: Plus,
  label: Tag,
  drag: GripVertical,
  'chevron-left': ChevronLeft,
  'chevron-up': ChevronUp,
  minimize: Minus,
  previews: AppWindow,
  'zoom-in': ZoomIn,
  'zoom-out': ZoomOut,
  grid: LayoutGrid,
  list: List,
  'parent-folder': FolderUp,
  file: File,
  'file-text': FileText,
  'file-image': FileImage,
  'file-video': FileVideo,
  'file-audio': FileAudio,
  'file-archive': FileArchive,
  'file-model': Box,
  folder: Folder,
  details: PanelRight,
  profile: CircleUserRound,
  actions: EllipsisVertical,
  rename: Pencil,
  appearance: Palette,
  notifications: Bell,
  shortcuts: Keyboard,
  projects: FolderTree,
  templates: LayoutTemplate,
  providers: KeyRound,
  miniplayer: PictureInPicture2,
  'restore-player': SquareArrowOutUpRight,
  'play-media': Play,
  'pause-media': Pause,
  'forward-media': StepForward,
  'rewind-media': Rewind,
};

export const ActionIcon = React.memo(function ActionIcon({ name }: { name: ActionIconName }) {
  const Icon = icons[name];
  return <Icon className="action-icon" aria-hidden="true" strokeWidth={1.75} />;
});
