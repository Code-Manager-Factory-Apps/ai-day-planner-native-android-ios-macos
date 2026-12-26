import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'

function App() {
  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="#today" aria-label="Dayloom home">dayloom</a>
        <span className="offline-status"><span aria-hidden="true" /> Ready offline</span>
      </header>
      <section className="welcome" id="today" aria-labelledby="page-title">
        <p className="eyebrow">A little more room in your day</p>
        <h1 id="page-title">Make a plan that fits.</h1>
        <p className="intro">Gather what’s on your mind, then shape a day with space to do it.</p>
        <button className="primary-button" type="button">Start with your tasks <span aria-hidden="true">↗</span></button>
      </section>
      <footer className="footer-note">Your plans stay on this device.</footer>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
