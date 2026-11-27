import type { I18nClient } from '@payloadcms/translations'
import type { BasePayload, PayloadHandler } from 'payload'

import type { CustomTranslationsKeys, CustomTranslationsObject } from '../i18n/types.js'
import type { PayloadTOTPConfig, UserWithTotp } from '../types.js'

import { removeTotpForUser, resetTotpForUser } from '../server/admin.js'
import { canManageTotp } from '../utilities/canManageTotp.js'

export function adminRemoveHandler(pluginOptions: PayloadTOTPConfig) {
  const handler: PayloadHandler = async (req) => {
    const { payload } = req as unknown as { payload: BasePayload; user?: UserWithTotp }
    const i18n = req.i18n as unknown as I18nClient<CustomTranslationsObject, CustomTranslationsKeys>

    const hasAccess = await canManageTotp(pluginOptions, req)
    if (!hasAccess) {
      return Response.json({ message: i18n.t('error:unauthorized'), ok: false })
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any
    try {
      data = req.json && (await req.json())
    } catch {
      /* ignore */
    }

    if (!data || typeof data !== 'object' || typeof data['userId'] !== 'string') {
      return Response.json({ message: i18n.t('error:unspecific'), ok: false })
    }

    const res = await removeTotpForUser({ payload, userId: data['userId'] })
    if (!res.ok) {
      return Response.json({ message: res.message || i18n.t('error:unspecific'), ok: false })
    }
    return Response.json({ ok: true })
  }

  return handler
}

export function adminResetHandler(pluginOptions: PayloadTOTPConfig) {
  const handler: PayloadHandler = async (req) => {
    const { payload } = req as unknown as { payload: BasePayload; user?: UserWithTotp }
    const i18n = req.i18n as unknown as I18nClient<CustomTranslationsObject, CustomTranslationsKeys>

    const hasAccess = await canManageTotp(pluginOptions, req)
    if (!hasAccess) {
      return Response.json({ message: i18n.t('error:unauthorized'), ok: false })
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any
    try {
      data = req.json && (await req.json())
    } catch {
      /* ignore */
    }

    if (!data || typeof data !== 'object' || typeof data['userId'] !== 'string') {
      return Response.json({ message: i18n.t('error:unspecific'), ok: false })
    }

    const res = await resetTotpForUser({ payload, userId: data['userId'] })
    if (!res.ok) {
      return Response.json({ message: res.message || i18n.t('error:unspecific'), ok: false })
    }
    return Response.json({ ok: true })
  }

  return handler
}

export interface IResponse {
  message?: string
  ok: boolean
}
