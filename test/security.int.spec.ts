import type { Access, PayloadRequest } from 'payload'

import { adminRemoveHandler, adminResetHandler } from '../src/api/admin.js'
import { removeEndpointHandler } from '../src/api/remove.js'
import { setSecret } from '../src/api/setSecret.js'
import { verifyToken } from '../src/api/verifyToken.js'
import { totpAccess } from '../src/totpAccess.js'
import type { PayloadTOTPConfig, UserWithTotp } from '../src/types.js'
import { getSafeBackURL } from '../src/utilities/getSafeBackURL.js'

jest.mock('../src/setCookie.js', () => ({ setCookie: jest.fn() }))

const pluginOptions: PayloadTOTPConfig = {
	collection: 'users',
	userSpecificForceTotpField: { enabled: true },
}

const makeUser = (overrides: Partial<UserWithTotp> = {}) => ({
	collection: 'users',
	forceTotp: false,
	hasTotp: false,
	id: 'admin',
	_strategy: 'local-jwt',
	...overrides,
})

function makeRequest(user: ReturnType<typeof makeUser> | null, options = pluginOptions) {
	const update = jest.fn()
	const json = jest.fn(async () => ({ userId: 'target' }))
	const req = {
		i18n: { t: (key: string) => key },
		json,
		payload: { config: { custom: { totp: { pluginOptions: options } } }, update },
		user,
	} as unknown as PayloadRequest
	return { json, req, update }
}

describe.each([
	{ handler: adminRemoveHandler, forceTotp: false },
	{ handler: adminResetHandler, forceTotp: true },
])('authenticator management', ({ handler, forceTotp }) => {
	it('requires a verified session in the protected collection before checking permission', async () => {
		const adminManageAccess = jest.fn(async () => true)
		const options = { ...pluginOptions, adminManageAccess }

		for (const user of [
			makeUser(),
			makeUser({ _strategy: 'api-key' }),
			makeUser({ collection: 'staff', _strategy: 'totp' }),
			null,
		]) {
			const { req, json, update } = makeRequest(user, options)
			expect(await (await handler(options)(req)).json()).toEqual({
				message: 'error:unauthorized',
				ok: false,
			})
			expect(json).not.toHaveBeenCalled()
			expect(update).not.toHaveBeenCalled()
		}
		expect(adminManageAccess).not.toHaveBeenCalled()
	})

	it('allows the existing admin operation when both checks pass', async () => {
		const options = { ...pluginOptions, adminManageAccess: () => true }
		const { req, update } = makeRequest(makeUser({ _strategy: 'totp' }), options)
		expect(await (await handler(options)(req)).json()).toEqual({ ok: true })
		expect(update).toHaveBeenCalledWith(
			expect.objectContaining({ data: { forceTotp, totpSecret: null }, id: 'target' }),
		)
	})
})

it.each([setSecret, verifyToken, removeEndpointHandler])(
	'refuses accounts from a different auth collection',
	async (handler) => {
		const { req, json } = makeRequest(makeUser({ collection: 'staff' }))
		expect(await (await handler(pluginOptions)(req)).json()).toEqual({
			message: 'error:unauthorized',
			ok: false,
		})
		expect(json).not.toHaveBeenCalled()
	},
)

describe('enrolment access', () => {
	const own = { id: { equals: 'admin' } }
	const scope = { active: { equals: true } }
	const inner: Access = () => scope

	it.each([
		{ options: { ...pluginOptions, forceSetup: true }, user: makeUser() },
		{ options: pluginOptions, user: makeUser({ forceTotp: true }) },
	])('permits only the enrolment account read while setup is pending', async ({ options, user }) => {
		const { req } = makeRequest(user, options)
		expect(await totpAccess(inner)({ req })).toBe(false)
		expect(await totpAccess(inner, { allowOwnRead: true })({ req })).toEqual({
			and: [scope, own],
		})
		expect(await totpAccess(() => false, { allowOwnRead: true })({ req })).toBe(false)
	})

	it.each([
		null,
		makeUser({ collection: 'staff' }),
		makeUser({ _strategy: 'api-key' }),
		makeUser({ _strategy: 'totp', forceTotp: true, hasTotp: true }),
	])('preserves the access policy outside pending enrolment', async (user) => {
		const { req } = makeRequest(user, { ...pluginOptions, forceSetup: true })
		expect(await totpAccess(inner)({ req })).toEqual(scope)
	})
})

describe('post-authentication navigation', () => {
	const config = { adminRoute: '/cms', origin: 'https://cms.example' }

	it('preserves an in-admin return path with its query and fragment', () => {
		expect(getSafeBackURL({ ...config, back: '/cms/account?tab=security#2fa' })).toBe(
			'https://cms.example/cms/account?tab=security#2fa',
		)
	})

	it.each([undefined, 'https://other.example/cms', '/cms-tools', 'data:text/plain,hi'])(
		'falls back to the admin root for an unavailable or disallowed return path',
		(back) => {
			expect(getSafeBackURL({ ...config, back })).toBe('https://cms.example/cms')
		},
	)
})
