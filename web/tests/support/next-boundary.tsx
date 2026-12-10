import { Component, type ReactNode } from "react";

// Stands in for Next's RedirectBoundary: an error boundary catches what a transition throws, and
// shows the message of what it caught. Next delivers a Server Action's redirect by rejecting the
// action's promise (server-action-reducer.js), with the message "NEXT_REDIRECT"
export class NextBoundary extends Component<{ children: ReactNode }, { caught: Error | null }> {
  state: { caught: Error | null } = { caught: null };
  static getDerivedStateFromError(error: Error) {
    return { caught: error };
  }
  render() {
    return this.state.caught === null ? this.props.children : <p>{this.state.caught.message}</p>;
  }
}
