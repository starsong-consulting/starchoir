import React from 'react';
import { BarChart3, FilePenLine, FileText, Globe, Image, Layers, ListChecks, MessageSquare, Puzzle, Search, Terminal, type LucideIcon } from 'lucide-react';

const tools = new Map<string, LucideIcon>([
  ['bash', Terminal], ['background', Terminal],
  ['read', FileText], ['write', FilePenLine], ['edit', FilePenLine],
  ['find', Search], ['grep', Search], ['fffind', Search], ['ffgrep', Search], ['ls', Search], ['session_archive', Search],
  ['web_search', Globe], ['fetch_content', Globe], ['source_check', Globe],
  ['intercom', MessageSquare], ['ask_user_question', MessageSquare], ['remote_message', MessageSquare], ['remote_reply', MessageSquare],
  ['todo', ListChecks], ['subagent', Layers], ['plot_graph', BarChart3], ['view_image', Image], ['image_generation', Image],
]);

export function ToolGlyph({ name, grouped }: { name?: string; grouped?: boolean }) {
  const Icon = grouped ? Layers : tools.get(name ?? '') ?? Puzzle;
  return <span className="tool-glyph" aria-hidden="true"><Icon size={12} strokeWidth={1.75} /></span>;
}
