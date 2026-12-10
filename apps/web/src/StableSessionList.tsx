import React from 'react';
interface Position { top: number; height: number; }
type Props = React.HTMLAttributes<HTMLElement> & { revision?: object; searchKey?: string };
export class StableSessionList extends React.Component<Props, object, Position> {
  private viewport = React.createRef<HTMLElement>();
  private content = React.createRef<HTMLDivElement>();
  private position: Position = { top: 0, height: 0 };
  private observer?: ResizeObserver;
  private browseTop = 0;
  componentDidMount() {
    const node = this.viewport.current!; this.position = { top: node.scrollTop, height: node.clientHeight };
    if (typeof ResizeObserver !== 'undefined') { this.observer = new ResizeObserver(() => this.restore()); this.observer.observe(node); }
  }
  componentWillUnmount() { this.observer?.disconnect(); }
  shouldComponentUpdate(next: Props) { return next.revision === undefined || next.revision !== this.props.revision; }
  getSnapshotBeforeUpdate(): Position {
    const node = this.viewport.current!;
    return node.clientHeight && (!this.position.height || node.clientHeight === this.position.height) ? { top: node.scrollTop, height: node.clientHeight } : this.position;
  }
  componentDidUpdate(previous: Props, _state: object, position: Position) {
    if (previous.searchKey !== this.props.searchKey) {
      if (!previous.searchKey) this.browseTop = position.top;
      position = { ...position, top: this.props.searchKey ? 0 : this.browseTop };
      this.position = position; this.restore(); return;
    }
    // Every inventory refresh lands here. Reading layout after the commit would force a layout of the whole page,
    // so only write the space reservation; with it the browser keeps the scroll position by itself.
    this.position = position; this.reserve();
  }
  private padding?: number;
  private reserve() {
    const content = this.content.current; if (!content || !this.position.height || this.padding === undefined) return;
    const minimum = this.position.top ? Math.max(0, this.position.top + this.position.height - this.padding) : 0;
    const value = minimum ? `${minimum}px` : '';
    if (content.style.minHeight !== value) content.style.minHeight = value;
  }
  private restore() {
    const node = this.viewport.current; const content = this.content.current; if (!node || !content || !node.clientHeight) return;
    this.position.height = node.clientHeight;
    // Retain enough space to avoid clamping the scroll position when rows disappear.
    // The scroll container's padding is already outside the content, so including it
    // would add more empty space on every inventory refresh at the bottom.
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    const padding = this.padding = (parseFloat(style?.paddingTop ?? '') || 0) + (parseFloat(style?.paddingBottom ?? '') || 0);
    const minimum = this.position.top ? Math.max(0, this.position.top + node.clientHeight - padding) : 0;
    content.style.minHeight = minimum ? `${minimum}px` : '';
    if (node.scrollTop !== this.position.top) node.scrollTop = this.position.top;
  }
  render() {
    const { revision: _revision, searchKey: _searchKey, ...props } = this.props;
    return <nav {...props} ref={this.viewport} onScroll={event => {
      const node = event.currentTarget;
      if (node.clientHeight && (!this.position.height || node.clientHeight === this.position.height)) this.position = { top: node.scrollTop, height: node.clientHeight };
      this.props.onScroll?.(event);
    }}><div ref={this.content}>{this.props.children}</div></nav>;
  }
}
