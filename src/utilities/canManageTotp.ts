import type { PayloadRequest } from 'payload'

import type { PayloadTOTPConfig } from '../types.js'

export async function canManageTotp(
	{ adminManageAccess, collection }: PayloadTOTPConfig,
	req: PayloadRequest,
): Promise<boolean> {
	const { user } = req
	if (
		!adminManageAccess ||
		!user ||
		user.collection !== collection ||
		!('_strategy' in user) ||
		user._strategy !== 'totp'
	) {
		return false
	}

	try {
		return Boolean(await adminManageAccess({ req }))
	} catch {
		return false
	}
}
