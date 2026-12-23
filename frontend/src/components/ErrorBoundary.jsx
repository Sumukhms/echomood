import { Component } from "react";
import { report } from "../usage";

/** Shows a way out instead of a blank page when something on screen breaks. */
export default class ErrorBoundary extends Component {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch() {
    report("render");
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div role="alert" className={`${this.props.compact ? "py-20" : "min-h-screen"} flex flex-col items-center justify-center text-center px-6 text-white`}>
        <h1 className="text-xl font-bold">Something went wrong here</h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-sm">
          {this.props.compact ? "Your music keeps playing. Reload the page, or open another tab from the menu." : "Reload the page to carry on. Your playlists and Journal are safe."}
        </p>
        <button className="btn-primary mt-5 px-5 py-2" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
