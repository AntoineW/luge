import Helpers from '../core/Helpers'
import Plugin from '../core/Plugin'

export default class Transition extends Plugin {
  /**
   * Constructor
   */
  constructor (luge) {
    super('transition')

    this.luge = luge

    this.url = window.location.href
    this.oldUrl = window.location.href
    this.pathname = window.location.pathname
    this.pageFetched = null
    this.currentPage = null
    this.reload = this.luge._settings.transition.reload

    this.prevScrollTop = 0
    this.newScrollTop = 0

    this.transitions = {
      in: {},
      out: {}
    }

    this.linkTransition = false
    this.isNavigating = false
    this.pendingNavigation = null
    this.historyNavigation = false

    this.listeners = { linkHandler: this.linkHandler.bind(this) }

    luge.transition = {
      add: this.add.bind(this),
      getOldUrl: this.getOldUrl.bind(this),
      getNewUrl: this.getNewUrl.bind(this),
    }
  }

  /**
   * Init
   */
  init () {
    this.currentPage = document.querySelector('[data-lg-page]')
    if (this.currentPage) {
      this.reload = this.currentPage.hasAttribute('data-lg-reload') ? true : this.luge._settings.transition.reload
    }

    this.useViewportHistory = !this.reload && this.luge._settings.transition.viewTransition && typeof document.startViewTransition === 'function'
    if (this.useViewportHistory) {
      history.scrollRestoration = 'manual'
      this.scrollPositions = new Map()
      this.entryKey = this.historyKey()
    }

    this.initLoader()

    if (!this.reload) {
      window.addEventListener('popstate', this.historyStateChanged.bind(this))
    }

    this.luge.lifecycle.add('pageInit', this.pageInit.bind(this))
    this.luge.lifecycle.add('pageFetch', this.pageFetch.bind(this))
    this.luge.lifecycle.add('pageOut', this.pageOut.bind(this))
    this.luge.lifecycle.add('pageIn', this.pageIn.bind(this), 10, 'transition')
    this.luge.lifecycle.add('pageCreate', this.pageCreate.bind(this))
    this.luge.lifecycle.add('pageKill', this.pageKill.bind(this), 999, 'transition')

    this.luge.emitter.on('update', this.updateHandler.bind(this))
    this.luge.emitter.on('afterReveal', this.navigationComplete.bind(this))
  }

  /**
   * Bind links event
   */
  bindLinksEvent () {
    if (document.querySelector('[data-lg-page]')) {
      document.querySelectorAll('a').forEach(el => {
        el.addEventListener('click', this.listeners.linkHandler)
      })
    }
  }

  /**
   * Unbind links handler
   */
  unbindLinksEvent () {
    document.querySelectorAll('a').forEach(el => { el.removeEventListener('click', this.listeners.linkHandler) })
  }

  /**
   * Update handler
   */
  updateHandler () {
    this.unbindLinksEvent()
    this.bindLinksEvent()
  }

  /**
   * Link handler
   * @param {Event} e Mouse event
   */
  linkHandler (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (e.button !== undefined && e.button !== 0)) {
      return
    }
    const element = e.currentTarget
    if (element.hasAttribute('download')) {
      return
    }
    const href = element.getAttribute('href')

    if (href &&
      href.indexOf('#') !== 0 &&
      href.indexOf('tel') !== 0 &&
      href.indexOf('mailto') !== 0 &&
      href.indexOf('/email-protection') === -1 &&
      !element.closest('#wpadminbar') &&
      element.getAttribute('data-lg-transition') !== 'disabled' &&
      element.getAttribute('target') !== '_blank') {
      // Check if it's an internal URL
      if (href.indexOf(window.location.origin) === 0 ||
          href.indexOf('/') === 0 ||
          href.indexOf('/') === -1) {
        e.preventDefault()

        if (href === window.location.href || href === window.location.pathname) {
          return
        }

        if (element.hasAttribute('data-lg-transition')) {
          this.linkTransition = {
            name: Helpers.toCamelCase(element.getAttribute('data-lg-transition')),
            element: element
          }
        } else {
          this.linkTransition = false
        }

        this.navigateTo(href)
      }
    }
  }

  /**
   * Navigate to page
   * @param {URL} url New page URL
   */
  navigateTo (url, fromHistory = false) {
    if (this.isNavigating) {
      this.pendingNavigation = { url, fromHistory, linkTransition: this.linkTransition }
      return
    }

    this.oldUrl = this.url
    this.url = url
    this.historyNavigation = fromHistory

    this.useViewTransition = false
    if (this.reload) {
      // Prefetch new URL
      const prefetchLink = document.createElement('link')
      prefetchLink.rel = 'prefetch'
      prefetchLink.href = url
      document.head.appendChild(prefetchLink)

      // Change URL after pageOut
      this.luge.lifecycle.add('siteReload', (done) => {
        window.location = url
      })

      // Call cycle
      this.luge.lifecycle._cycle('reload')
    } else {
      this.isNavigating = true
      this.useViewTransition = this.useViewportHistory && !this.linkTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (this.useViewTransition) {
        this.luge.lifecycle._cycle('transition', { pageCreate: run => this.captureViewport(run) })
      } else {
        this.luge.lifecycle._cycle('transition')
      }
    }
  }

  /**
   * Start the latest queued navigation after the current cycle has finished.
   */
  async navigationComplete (cycle) {
    if (cycle !== 'transition') return

    if (this.view) {
      // Reveals may start before the snapshots finish. Serialize the next navigation.
      await this.view.finished.catch(() => {})
      this.view = null
      this.pageInReady = null
    }

    // LifeCycle queues its final proceed after emitting afterReveal. Let that
    // frame finish before another cycle can reset its shared counters.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      this.isNavigating = false
      const pending = this.pendingNavigation
      this.pendingNavigation = null
      if (pending) {
        this.linkTransition = pending.linkTransition
        this.navigateTo(pending.url, pending.fromHistory)
      }
    }))
  }

  // Keep separate scroll positions even for repeat visits to the same URL.
  historyKey () {
    if (!history.state?.lugeEntry) {
      history.replaceState({ ...history.state, lugeEntry: Math.random().toString(36).slice(2) }, '')
    }
    return history.state.lugeEntry
  }

  captureViewport (createPage) {
    const root = document.documentElement
    const lenis = this.luge.smoothscroll?.lenis
    const resumeScroll = lenis && !lenis.isStopped
    if (resumeScroll) lenis.stop()
    root.classList.add('lg-view-transition')
    // The swap runs synchronously. Waiting for a lifecycle frame here can stall capture.
    this.view = document.startViewTransition(createPage)
    const view = this.view
    const animate = this.luge._settings.transition.animateView
    if (animate) {
      // Hold the snapshots until the caller's animation settles. A skipped capture
      // still commits the new page and never starts the animation.
      this.pageInReady = new Promise(resolve => {
        view.finished.then(resolve, resolve)
        view.ready.then(async () => {
          // A paused animation on the snapshot tree keeps a Level 1 transition alive.
          // Both keyframes are identical; the caller controls all visible motion.
          const hold = root.animate([{ opacity: 1 }, { opacity: 1 }], {
            duration: 1000,
            pseudoElement: '::view-transition'
          })
          hold.pause()
          try {
            await Promise.race([animate(view, resolve), view.finished])
          } finally {
            hold.cancel()
          }
        }).catch(() => view.skipTransition())
      })
    } else {
      view.ready.catch(() => {})
    }
    const clear = () => {
      root.classList.remove('lg-view-transition')
      if (resumeScroll) lenis.start()
    }
    this.view.finished.then(clear, clear)
  }

  /**
   * Page init
   * @param {Function} done Done function
   */
  pageInit (done) {
    this.bindLinksEvent()

    done()
  }

  /**
   * Init loader
   */
  initLoader () {
    const loader = document.querySelector('[data-lg-loader]')

    if (loader) {
      loader.style.transition = 'none'
      loader.classList.add('lg-loader', 'lg-loader--' + loader.getAttribute('data-lg-loader'))
      this.luge.ticker.nextTick(() => {
        loader.style.transition = ''
      })
    }

    if (loader && loader.getAttribute('data-lg-loader') === 'lottie' && typeof lottie === 'object') {
      const animOut = loader.getAttribute('data-lg-loader-out')
      let playerOut = false
      let animIn = loader.getAttribute('data-lg-loader-in')
      let playerIn = false

      if (animOut) {
        playerOut = lottie.loadAnimation({
          container: loader,
          renderer: 'svg',
          loop: false,
          autoplay: false,
          path: animOut,
          rendererSettings: {
            preserveAspectRatio: 'none'
          }
        })
      }

      if (animIn === 'reverse') {
        animIn = animOut
      }

      if (animIn) {
        playerIn = lottie.loadAnimation({
          container: loader,
          renderer: 'svg',
          loop: false,
          autoplay: false,
          path: animIn,
          rendererSettings: {
            preserveAspectRatio: 'none'
          }
        })

        if (animIn === animOut) {
          playerIn.setDirection(-1)
        }
      }

      loader.playerOut = playerOut
      loader.playerIn = playerIn
    }
  }

  /**
   * Fetch
   * @param {Function} done Done function
   */
  pageFetch (done) {
    const self = this

    if (this.url) {
      const url = this.url
      return fetch(url, { credentials: 'include' })
        .then(function (response) {
          if (!response.ok) {
            throw new Error('Navigation request failed: ' + response.status)
          }
          return response.text()
        }).then(async function (body) {
          self.pageFetched = body
          if (self.useViewTransition && self.luge._settings.transition.prepare) {
            self.fetchedDocument = new DOMParser().parseFromString(body, 'text/html')
            await self.luge._settings.transition.prepare(self.fetchedDocument)
          }

          done()
        }).catch(() => {
          // Let the browser handle offline/error pages; do not advance with invalid HTML.
          window.location.assign(self.pendingNavigation ? self.pendingNavigation.url : url)
        })
    }
  }

  /**
   * Page create
   * @param {Function} done Done function
   */
  pageCreate (done) {
    // Convert data to HTML
    const html = this.fetchedDocument || new DOMParser().parseFromString(this.pageFetched, 'text/html')
    this.fetchedDocument = null
    if (this.useViewportHistory) {
      if (this.entryKey) this.scrollPositions.set(this.entryKey, window.scrollY)
      if (!this.historyNavigation && !this.pendingNavigation?.fromHistory) {
        history.replaceState({ ...history.state, lugeScroll: window.scrollY }, '')
      }
      this.newScrollTop = this.historyNavigation
        ? this.scrollPositions.get(history.state?.lugeEntry) ?? history.state?.lugeScroll ?? 0
        : 0
    }

    // Get containers
    const newPage = html.querySelector('[data-lg-page]')

    if (newPage) {
      // Switch containers
      this.currentPage.insertAdjacentElement('beforebegin', newPage)

      if (!this.useViewTransition) newPage.style.opacity = 0

      this.currentPage.style.opacity = 0
      this.currentPage.style.position = 'absolute'
      this.currentPage.style.top = 0
      this.currentPage.style.left = '-999em'
      this.currentPage.style.width = '100%'

      // Switch classes
      document.querySelector('body').className = html.querySelector('body').className

      // Switch metas
      document.querySelectorAll('meta[name="description"], meta[name="keywords"], meta[property="og:image"]').forEach(element => {
        element.parentNode.removeChild(element)
      })
      html.querySelectorAll('meta[name="description"], meta[name="keywords"], meta[property="og:image"]').forEach(element => {
        document.querySelector('head title').insertAdjacentElement('afterend', element)
      })

      // Set title
      const oldTitle = document.querySelector('head title')
      const newTitle = html.querySelector('head title')

      if (oldTitle && newTitle) {
        oldTitle.innerText = newTitle.innerText
      }
    } else {
      // Force reload when no page is found
      window.location = this.pendingNavigation ? this.pendingNavigation.url : this.url
      return
    }

    // Reset scroll
    window.scroll({
      top: this.newScrollTop,
      left: 0,
      behavior: 'instant'
    })
    if (this.useViewportHistory) {
      const lenis = this.luge.smoothscroll?.lenis
      lenis?.resize()
      lenis?.scrollTo(window.scrollY, { immediate: true, force: true })
    }
    const scrollTop = this.useViewportHistory ? window.scrollY : 0
    window.scrollTop = scrollTop
    window.smoothScrollTop = scrollTop
    window.unifiedScrollTop = scrollTop

    this.prevScrollTop = 0
    this.newScrollTop = 0

    this.luge.emitter.emit('pageTransition', html)

    // Change page url
    // A history traversal already changed the URL. Pushing here would discard
    // its forward entries, including when traversal overlaps a pending fetch.
    if (!this.historyNavigation && !this.pendingNavigation?.fromHistory && new URL(this.url, window.location.href).href !== window.location.href) {
      history.pushState(null, null, this.url)
    }
    if (this.useViewportHistory) {
      // An intermediate page superseded by Back does not own the selected history entry.
      this.entryKey = this.pendingNavigation?.fromHistory ? null : this.historyKey()
    }

    done()
  }

  /**
   * Page kill
   * @param {Function} done Done function
   */
  pageKill (done) {
    const oldPage = this.currentPage
    oldPage.parentNode.removeChild(oldPage)

    this.currentPage = document.querySelector('[data-lg-page]')

    // Fallback to reload if no page is found
    if (!this.currentPage) {
      window.location = this.pendingNavigation ? this.pendingNavigation.url : this.url
      return
    }

    this.reload = this.currentPage.hasAttribute('data-lg-reload') ? true : this.luge._settings.transition.reload

    done()
  }

  /**
   * Page out
   * @param {Function} done Done function
   */
  pageOut (done) {
    if (this.useViewTransition) {
      done()
      return
    }
    const self = this
    const page = document.querySelector('[data-lg-page]')

    if (page) {
      const pageName = Helpers.toCamelCase(page.getAttribute('data-lg-page'))
      let transition = false
      let element = null

      if (this.linkTransition && typeof this.transitions.out[this.linkTransition.name] === 'function') {
        transition = this.transitions.out[this.linkTransition.name]
        element = this.linkTransition.element

        // Reset link transition
        this.linkTransition = false
      } else if (typeof this.transitions.out[pageName] === 'function') {
        transition = this.transitions.out[pageName]
      } else if (typeof page.onpageout === 'function') {
        transition = page.onpageout
      } else if (typeof this.transitions.out.default === 'function') {
        transition = this.transitions.out.default
      }

      if (transition) {
        transition(page, done, element)
      } else {
        const loader = document.querySelector('[data-lg-loader]')

        if (loader) {
          if (loader.playerOut) {
            loader.playerOut.stop()
            loader.playerOut.renderer.svgElement.style.opacity = 1
            loader.playerOut.play()

            loader.playerOut.addEventListener('complete', () => {
              if (!self.reload) {
                loader.playerOut.renderer.svgElement.style.opacity = ''
              }

              done()
            }, { once: true })
          } else {
            const duration = window.getComputedStyle(document.querySelector('[data-lg-loader]')).getPropertyValue('transition-duration')

            if (duration !== '' && duration !== '0s') {
              loader.addEventListener('transitionend', done, { once: true })
            } else {
              done()
            }
          }

          loader.classList.add('is-visible')
        } else {
          done()
        }
      }
    } else {
      done()
    }

    this.unbindLinksEvent()
  }

  /**
   * Page in
   * @param {Function} done Done function
   */
  pageIn (done) {
    if (this.view) {
      const ready = this.pageInReady || this.view.finished
      ready.then(done, done)
      return
    }
    const page = document.querySelector('[data-lg-page]')

    if (page) {
      const pageName = Helpers.toCamelCase(page.getAttribute('data-lg-page'))
      let transition = false

      page.style.opacity = ''

      if (typeof this.transitions.in[pageName] === 'function') {
        transition = this.transitions.in[pageName]
      } else if (typeof page.onpagein === 'function') {
        transition = page.onpagein
      } else if (typeof this.transitions.in.default === 'function') {
        transition = this.transitions.in.default
      }

      if (transition) {
        transition(page, done)
      } else {
        const loader = document.querySelector('[data-lg-loader]')

        if (loader && loader.classList.contains('is-visible')) {
          if (loader.playerIn) {
            loader.playerIn.stop()
            loader.playerIn.renderer.svgElement.style.opacity = 1
            if (loader.getAttribute('data-lg-loader-in') === 'reverse') {
              loader.playerIn.goToAndPlay(loader.playerIn.totalFrames, true)
            } else {
              loader.playerIn.play()
            }

            loader.playerIn.addEventListener('complete', () => {
              loader.playerIn.renderer.svgElement.style.opacity = ''
              loader.classList.remove('is-visible')
              done()
            }, { once: true })
          } else {
            const duration = window.getComputedStyle(document.querySelector('[data-lg-loader]')).getPropertyValue('transition-duration')

            if (duration !== '' && duration !== '0s') {
              loader.addEventListener('transitionend', done, { once: true })
            } else {
              done()
            }

            loader.classList.remove('is-visible')
          }
        } else {
          done()
        }
      }
    } else {
      done()
    }
  }

  /**
   * History change
   */
  historyStateChanged () {
    const destination = this.pendingNavigation ? this.pendingNavigation.url : this.url
    let url = ''
    if (destination.indexOf(window.location.origin) === 0) {
      url = new URL(destination)
    } else {
      url = new URL(window.location.origin + destination)
    }

    if (url.pathname !== window.location.pathname) {
      if (this.useViewportHistory) {
        this.view?.skipTransition()
        this.navigateTo(window.location.href, true)
        return
      }
      this.prevScrollTop = window.scrollY

      this.luge.ticker.nextTick(() => {
        this.newScrollTop = window.scrollY

        window.scroll({
          top: this.prevScrollTop,
          left: 0,
          behavior: 'instant'
        })
      })

      this.navigateTo(window.location.href, true)
    }
  }

  /**
   * Add transition animation
   * @param {String} type Transition type (in | out)
   * @param {Function} callback Callback function
   * @param {String} pageName Page name
   */
  add (type, pageName = 'default', callback) {
    if (this.transitions[type]) {
      pageName = Helpers.toCamelCase(pageName)

      if (!this.transitions[type][pageName]) {
        this.transitions[type][pageName] = callback
      }
    }
  }

  /**
   * Get old URL
   * @returns {String} Old URL
   */
  getOldUrl () {
    return this.oldUrl
  }

  /**
   * Get new URL
   * @returns {String} New URL
   */
  getNewUrl () {
    return this.url
  }
}
