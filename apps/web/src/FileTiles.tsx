import { ActionIcon, type ActionIconName } from './ActionIcon.tsx';
import { Segmented } from './CommandControls.tsx';

const kinds: [RegExp, ActionIconName][] = [
  [/\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico|tiff?)$/i, 'file-image'],
  [/\.(?:mp4|webm|mov|m4v|mkv|avi)$/i, 'file-video'],
  [/\.(?:mp3|wav|ogg|m4a|flac|opus|aac)$/i, 'file-audio'],
  [/\.(?:zip|tar|tgz|gz|bz2|xz|zst|7z|rar)$/i, 'file-archive'],
  [/\.(?:stl|obj|3mf|step|stp|ply|glb|gltf|scad)$/i, 'file-model'],
  [/\.(?:md|markdown|txt|log|csv|pdf|html?|json|ya?ml|toml|xml|[cm]?[jt]sx?|py|go|rs|c|h|cpp|sh|css)$/i, 'file-text'],
];

export function fileTypeIcon(name: string): ActionIconName {
  if (name.endsWith('/')) return 'folder';
  return kinds.find(([pattern]) => pattern.test(name))?.[1] ?? 'file';
}

/** Lucide file-type glyph for tiles and file list items; a trailing slash means a folder. */
export function FileTypeIcon({ name }: { name: string }) {
  return <span className="file-type-icon" aria-hidden="true"><ActionIcon name={fileTypeIcon(name)} /></span>;
}

/** Grid or list layout for folder, archive and shared-file tiles. */
export function TileViewToggle({ list, change }: { list: boolean; change: (list: boolean) => void }) {
  return <Segmented size="sm" label="Tile layout" value={list ? 'list' : 'grid'} onChange={value => change(value === 'list')} options={[
    { value: 'grid', icon: 'grid', label: <span className="sr-only">Grid view</span>, title: 'Grid view' },
    { value: 'list', icon: 'list', label: <span className="sr-only">List view</span>, title: 'List view' },
  ]} />;
}
