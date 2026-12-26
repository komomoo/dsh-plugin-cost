window.__ModuleLoader__.load({
  id: 'dsh-plugin-cost',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { Fragment, useEffect, useRef, useState } = React

    const NS = 'usagePrice'
    const messages = {
      zh: {
        turn: '本轮估算费用',
        session: '本会话估算费用',
        estimate: '按 DeepSeek 官方 API 价估算，包含峰谷时段和历史调价；分叉会话继承的历史用量不重复计费。仅供参考，以官方账单为准。',
        unavailable: '部分用量不在 DeepSeek 官方价表内，暂时无法完整估算。',
        aria: '{label} {price}。{detail}',
      },
      en: {
        turn: 'Estimated turn cost',
        session: 'Estimated session cost',
        estimate: 'Estimated with DeepSeek official API rates, including peak/off-peak and historical price changes. Fork-inherited history is not billed again. Your official bill is authoritative.',
        unavailable: 'Some usage does not match DeepSeek official pricing, so a complete estimate is unavailable.',
        aria: '{label}: {price}. {detail}',
      },
    }

    function formatYuan(cost) {
      const value = Number.isFinite(cost) && cost > 0 ? cost : 0
      return '¥' + value.toFixed(2)
    }

    const numericText = {
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    }

    // Same pill rhythm as the host's session usage reading in the composer dock.
    const dockAnchorStyle = {
      display: 'inline-flex',
      minWidth: 0,
      fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
    }
    const dockPillStyle = {
      ...numericText,
      display: 'inline-flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      padding: '1px 8px',
      color: 'var(--dsw-alias-label-tertiary)',
      lineHeight: 'inherit',
    }

    // The completed-turn row is a 28px secondary-text action cluster. This
    // reading sits between its usage trigger and clock, without adding a button.
    const turnPriceStyle = {
      ...numericText,
      display: 'inline-flex',
      alignItems: 'center',
      height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
      padding: '0 2px',
      color: 'var(--dsw-alias-label-tertiary)',
      fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))',
    }

    function SessionPrice({ useProjection, t }) {
      const usage = useProjection('tokenUsage')
      const quote = useProjection('dshPluginCost')
      if (usage === undefined || quote === undefined) return null
      const tokens = (usage.uncachedInputTokens ?? 0) + (usage.outputTokens ?? 0)
        + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      if (tokens <= 0) return null
      const price = quote.complete ? formatYuan(quote.cost) : '—'
      const detail = quote.complete ? t('estimate') : t('unavailable')
      return h('span', { style: dockAnchorStyle },
        h('span', {
          style: dockPillStyle,
          title: detail,
          'aria-label': t('aria', { label: t('session'), price, detail }),
          'data-dsh-plugin-cost': 'session',
        }, price))
    }

    function TurnPrice({ turn, useProjection, t }) {
      const anchorRef = useRef(null)
      const [target, setTarget] = useState(null)
      const quote = useProjection('dshPluginCost')
      const turnId = turn?.turn
      const entry = turnId === undefined ? undefined : quote?.byTurn?.[String(turnId)]
      const hasQuote = entry !== undefined

      useEffect(() => {
        const anchor = anchorRef.current
        const footer = anchor?.closest?.('[data-turn-tail]')
        if (!footer || !hasQuote) {
          setTarget(null)
          return undefined
        }

        let host = null
        const clear = () => {
          if (host !== null) {
            host.remove()
            host = null
            setTarget(null)
          }
        }
        // DSH 0.3 exposes no per-usage slot inside the built-in action row.
        // Keep this anchor narrow and local: only the current footer's usage
        // trigger is located, and the portal target is removed on cleanup.
        const sync = () => {
          // Usage is the last dialog trigger in the row; earlier action
          // plugins may add their own dialog buttons before it.
          const triggers = footer.querySelectorAll('button[aria-haspopup="dialog"]')
          const trigger = triggers[triggers.length - 1]
          const usageRoot = trigger?.parentElement
          if (!trigger || !usageRoot?.parentElement) {
            clear()
            return
          }
          if (host === null) {
            host = document.createElement('span')
            host.dataset.dshPluginCostHost = 'turn'
            setTarget(host)
          }
          if (host.parentElement !== usageRoot.parentElement || host.previousSibling !== usageRoot) {
            usageRoot.parentElement.insertBefore(host, usageRoot.nextSibling)
          }
        }

        sync()
        const observer = typeof MutationObserver === 'function' ? new MutationObserver(sync) : null
        observer?.observe(footer, { childList: true, subtree: true })
        return () => {
          observer?.disconnect()
          if (host !== null) host.remove()
        }
      }, [hasQuote, turnId])

      const anchor = h('span', { ref: anchorRef, hidden: true, 'aria-hidden': true })
      if (target === null || !hasQuote) return anchor
      const price = entry.complete ? formatYuan(entry.cost) : '—'
      const detail = entry.complete ? t('estimate') : t('unavailable')
      return h(Fragment, null,
        anchor,
        createPortal(
          h('span', {
            style: turnPriceStyle,
            title: detail,
            'aria-label': t('aria', { label: t('turn'), price, detail }),
            'data-dsh-plugin-cost': 'turn',
          }, price),
          target,
        ))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, messages))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-plugin-cost.session',
          order: 2,
          locale: NS,
        }, SessionPrice))
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-plugin-cost.turn',
          order: 50,
          locale: NS,
        }, TurnPrice))
      },
    }
  },
})
