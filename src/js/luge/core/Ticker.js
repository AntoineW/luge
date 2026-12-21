import Luge from './Core'

class Ticker {
  /**
   * Constructor
   */
  constructor () {
    this.callbacks = []
    this.onceCallbacks = []

    if (!Luge.settings.ticker.external) {
      this.fps = 60
      this.fpsInterval = 1000 / this.fps
      this.lastTickTime = null

      requestAnimationFrame(this._tick.bind(this))
    }
  }

  /**
   * Add a tick function
   * @param {Function} callback Tick function
   * @param {Object} context Context
   */
  add (callback, context) {
    let exists = false
    this.callbacks.forEach(object => {
      if (object.cb === callback && object.context === context) {
        exists = true
      }
    })

    if (!exists) {
      this.callbacks.push({
        cb: callback,
        context: context
      })
    }
  }

  /**
   * Remove a tick function
   * @param {Function} callback Tick function
   * @param {Object} context Context
   */
  remove (callback, context) {
    const entry = this.callbacks.find(object => object.cb === callback && object.context === context)
    if (!entry) return

    // An in-progress tick still holds the original list.
    entry.removed = true
    this.callbacks = this.callbacks.filter(object => object !== entry)
  }

  /**
   * Execute function at next tick
   * @param {Function} callback Function to execute
   * @param {Object} context Context
   */
  nextTick (callback, context) {
    this.onceCallbacks.push({
      cb: callback,
      context: context
    })
  }

  /**
   * Call tick function
   */
  _tick (nowTime) {
    const elapsedTime = nowTime - this.lastTickTime

    if (elapsedTime > this.fpsInterval) {
      this.tick(nowTime)
      this.lastTickTime = nowTime - (elapsedTime % this.fpsInterval)
    }

    if (!Luge.settings.ticker.external) {
      requestAnimationFrame(this._tick.bind(this))
    }
  }

  /**
   * Call tick functions
   */
  tick (nowTime) {
    this.callbacks.forEach(object => {
      if (!object.removed) object.cb.apply(object.context, [nowTime])
    })

    if (!this.onceCallbacks.length) return

    const callbacks = this.onceCallbacks.splice(0)
    callbacks.forEach(object => {
      object.cb.apply(object.context, [nowTime])
    })
  }
}

export default new Ticker()
