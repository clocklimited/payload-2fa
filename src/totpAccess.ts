import type { Access, BasePayload, Where } from 'payload'

import type { PayloadTOTPConfig, UserWithTotp } from './types.js'

export const totpAccess = (innerAccess?: Access, { allowOwnRead = false } = {}): Access => {
	return async (args) => {
		const {
			req: {
				payload: {
					config: {
						custom: {
							totp: { pluginOptions },
						},
					},
				},
				user,
			},
		} = args as unknown as { req: { payload: BasePayload; user: UserWithTotp } }

		const access = () => (innerAccess ? innerAccess(args) : Boolean(user))
		if (!user || user._strategy === 'totp' || user._strategy === 'api-key') {
			return access()
		}

		if (user.hasTotp) {
			return false
		}

		const { collection, forceSetup } = pluginOptions as PayloadTOTPConfig
		if ((user.collection && user.collection !== collection) || (!forceSetup && !user.forceTotp)) {
			return access()
		}

		// The setup view needs Payload's `me` operation to read the account being enrolled.
		if (!allowOwnRead) {
			return false
		}

		const result = await access()
		const ownDocument: Where = { id: { equals: user.id } }
		return result === true ? ownDocument : result && { and: [result, ownDocument] }
	}
}
