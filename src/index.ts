import type { TFunction } from '@payloadcms/translations'
import type { Access, CheckboxField, Config, Field, Payload, TextField, UIField } from 'payload'

import type { CustomTranslationsKeys } from './i18n/types.js'
import type { PayloadTOTPConfig } from './types.js'

import { adminRemoveHandler, adminResetHandler } from './api/admin.js'
import { removeEndpointHandler } from './api/remove.js'
import { setSecret } from './api/setSecret.js'
import { verifyToken } from './api/verifyToken.js'
import { deleteCookieAfterLogout } from './hooks/deleteCookieAfterLogout.js'
import { setHasTotp } from './hooks/setHasTotp.js'
import { i18n } from './i18n/index.js'
import { strategy } from './strategy.js'
import { totpAccess } from './totpAccess.js'
import { totpAttemptsCollection } from './utilities/codeAttempts.js'

const collectionOperations = ['create', 'delete', 'read', 'readVersions', 'unlock', 'update']
const wrappedConfigs = new WeakSet<object>()

function wrapPayloadAccess(payload: Payload, configured: Config) {
	const { config } = payload
	if (wrappedConfigs.has(config)) {
		return
	}
	wrappedConfigs.add(config)

	const operationsBySlug = new Map([
		['payload-jobs', collectionOperations],
		// The dashboard reads locks before the setup or verification redirect completes.
		['payload-locked-documents', collectionOperations.filter((operation) => operation !== 'read')],
		['payload-query-presets', collectionOperations],
	])
	if (config.folders) {
		operationsBySlug.set(config.folders.slug, collectionOperations)
	}

	const configuredSlugs = new Set(configured.collections?.map(({ slug }) => slug))
	for (const collection of config.collections) {
		const operations = operationsBySlug.get(collection.slug)
		if (!operations || configuredSlugs.has(collection.slug)) {
			continue
		}
		const access = collection.access as Record<string, Access | undefined>
		for (const operation of operations) {
			if (!collection.custom?.totp?.disableAccessWrapper?.[operation]) {
				access[operation] = totpAccess(access[operation])
			}
		}
	}

	const stats = config.globals.find(({ slug }) => String(slug) === 'payload-jobs-stats')
	if (stats && !configured.globals?.some(({ slug }) => slug === stats.slug)) {
		stats.access = {
			...stats.access,
			...Object.fromEntries(
				(['read', 'readVersions', 'update'] as const)
					.filter((operation) => !stats.custom?.totp?.disableAccessWrapper?.[operation])
					.map((operation) => [operation, totpAccess(stats.access[operation])]),
			),
		}
	}
}

const payloadTotp =
	(pluginOptions: PayloadTOTPConfig) =>
	(config: Config): Config => {
		return {
			...config,
			admin: {
				...(config.admin || {}),
				components: {
					...(config.admin?.components || {}),
					providers: [
						...(config.admin?.components?.providers || []),
						{
							path: '@clocklimited/payload-2fa/rsc#TOTPProvider',
							serverProps: {
								pluginOptions,
							},
						},
					],
					views: {
						...(config.admin?.components?.views || {}),
						SetupTOTP: {
							Component: {
								path: '@clocklimited/payload-2fa/rsc#TOTPSetup',
								serverProps: {
									pluginOptions,
								},
							},
							exact: true,
							path: '/setup-totp',
							sensitive: false,
							strict: true,
						},
						VerifyTOTP: {
							Component: {
								path: '@clocklimited/payload-2fa/rsc#TOTPVerify',
								serverProps: {
									pluginOptions,
								},
							},
							exact: true,
							path: '/verify-totp',
							sensitive: false,
							strict: true,
						},
					},
				},
			},
			collections: [
				...(config.collections || []).map((collection) => {
					if (collection.slug === pluginOptions.collection) {
						const existingFields: Field[] = [...(collection.fields || [])]

						const pluginAddedFields: Field[] = [
							{
								name: 'totpSecret',
								type: 'text',
								access: {
									create: () => false,
									read: () => false,
									update: () => false,
								},
								admin: {
									disableBulkEdit: true,
									disableListColumn: true,
									disableListFilter: true,
									hidden: true,
								},
								disableBulkEdit: true,
								disableListColumn: true,
								disableListFilter: true,
							} as TextField,
							{
								name: 'totpSecretUI',
								type: 'ui',
								admin: {
									components: {
										Field: {
											path: '@clocklimited/payload-2fa/rsc#TOTPField',
											serverProps: {
												pluginOptions,
											},
										},
									},
									disableListColumn: true,
								},
							} as UIField,
							{
								name: 'hasTotp',
								type: 'checkbox',
								access: {
									read: (params) => {
										const {
											data,
											req: { user },
										} = params

										if (data && user && data?.id === user?.id) {
											return true
										}

										if (pluginOptions.adminManageAccess) {
											return pluginOptions.adminManageAccess(params as Parameters<Access>[0])
										}

										return false
									},
								},
								admin: {
									disableBulkEdit: true,
									disableListColumn: true,
									disableListFilter: true,
									hidden: true,
								},
								hooks: {
									afterRead: [setHasTotp(pluginOptions)],
								},
								virtual: true,
							} as CheckboxField,
						]

						if (pluginOptions.userSpecificForceTotpField?.enabled) {
							const forceTotpFieldDefinition: CheckboxField = {
								name: 'forceTotp',
								type: 'checkbox',
								admin: {
									description: ({ t: defaultT }) => {
										const t =
											defaultT as unknown as TFunction<CustomTranslationsKeys>
										return t('totpPlugin:forceTotp:description')
									},
								},
								defaultValue: false,
								label: ({ t: defaultT }) => {
									const t =
										defaultT as unknown as TFunction<CustomTranslationsKeys>
									return t('totpPlugin:forceTotp:label')
								},
								required: false,
							}

							if (pluginOptions.userSpecificForceTotpField.access) {
								forceTotpFieldDefinition.access =
									pluginOptions.userSpecificForceTotpField.access
							}

							pluginAddedFields.push(forceTotpFieldDefinition)
						}

						return {
							...collection,
							access: {
								...(collection.access || {}),
								create:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.create
										? collection.access?.create
										: totpAccess(collection.access?.create),
								delete:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.delete
										? collection.access?.delete
										: totpAccess(collection.access?.delete),
								read:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.read
										? collection.access?.read
										: totpAccess(collection.access?.read, { allowOwnRead: true }),
								readVersions:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.readVersions
										? collection.access?.readVersions
										: totpAccess(collection.access?.readVersions),
								unlock:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.unlock
										? collection.access?.unlock
										: totpAccess(collection.access?.unlock),
								update:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.update
										? collection.access?.update
										: totpAccess(collection.access?.update),
							},
							auth: {
								...(typeof collection.auth === 'object' ? collection.auth : {}),
								strategies: [
									strategy,
									...(typeof collection.auth === 'object'
										? collection.auth?.strategies || []
										: []),
								],
							},
							fields: [...existingFields, ...pluginAddedFields],
							hooks: {
								...(collection.hooks || {}),
								afterLogout: [
									...(collection.hooks?.afterLogout || []),
									deleteCookieAfterLogout,
								],
							},
						}
					} else {
						return {
							...collection,
							access: {
								...(collection.access || {}),
								create:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.create
										? collection.access?.create
										: totpAccess(collection.access?.create),
								delete:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.delete
										? collection.access?.delete
										: totpAccess(collection.access?.delete),
								read:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.read
										? collection.access?.read
										: totpAccess(collection.access?.read),
								readVersions:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.readVersions
										? collection.access?.readVersions
										: totpAccess(collection.access?.readVersions),
								unlock:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.unlock
										? collection.access?.unlock
										: totpAccess(collection.access?.unlock),
								update:
									pluginOptions.disableAccessWrapper ||
									collection.custom?.totp?.disableAccessWrapper?.update
										? collection.access?.update
										: totpAccess(collection.access?.update),
							},
						}
					}
				}),
				totpAttemptsCollection,
			],
			custom: {
				...(config.custom || {}),
				totp: {
					pluginOptions,
				},
			},
			endpoints: [
				...(config.endpoints || []),
				{
					handler: setSecret(pluginOptions),
					method: 'post',
					path: '/setup-totp',
				},
				{
					handler: verifyToken(pluginOptions),
					method: 'post',
					path: '/verify-totp',
				},
				{
					handler: removeEndpointHandler(pluginOptions),
					method: 'post',
					path: '/remove-totp',
				},
				// Admin-only endpoints for managing other users' TOTP
				{
					handler: adminRemoveHandler(pluginOptions),
					method: 'post',
					path: '/admin/remove-user-totp',
				},
				{
					handler: adminResetHandler(pluginOptions),
					method: 'post',
					path: '/admin/reset-user-totp',
				},
			],
			globals: [
				...(config.globals || []).map((global) => {
					return {
						...global,
						access: {
							...(global.access || {}),
							read:
								pluginOptions.disableAccessWrapper ||
								global.custom?.totp?.disableAccessWrapper?.read
									? global.access?.read
									: totpAccess(global.access?.read),
							readVersions:
								pluginOptions.disableAccessWrapper ||
								global.custom?.totp?.disableAccessWrapper?.readVersions
									? global.access?.readVersions
									: totpAccess(global.access?.readVersions),
							update:
								pluginOptions.disableAccessWrapper ||
								global.custom?.totp?.disableAccessWrapper?.update
									? global.access?.update
									: totpAccess(global.access?.update),
						},
					}
				}),
			],
			i18n: i18n(config.i18n),
			onInit: async (payload) => {
				if (!pluginOptions.disableAccessWrapper) {
					wrapPayloadAccess(payload, config)
				}
				await config.onInit?.(payload)
			},
		}
	}

export { payloadTotp, totpAccess }
