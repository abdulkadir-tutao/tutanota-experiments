// @bundleInto:boot

import { RouteResolver } from "mithril"

export type ApplicationPaths = Record<string, RouteResolver>
type ViewResolvers = {
	login: RouteResolver
	signup: RouteResolver
	giftcard: RouteResolver
	recover: RouteResolver
	contact: RouteResolver
	contactSearch: RouteResolver
	settings: RouteResolver
}

export function applicationPaths({ login, signup, giftcard, recover, contact, contactSearch, settings }: ViewResolvers): ApplicationPaths {
	return {
		"/login": login,
		"/signup": signup,
		"/recover": recover,
		"/giftcard/": giftcard,
		"/contact": contact,
		"/contact/:listId": contact,
		"/contact/:listId/:contactId": contact,
		"/contactlist": contact,
		"/contactlist/:listId": contact,
		"/contactlist/:listId/:contactListId": contact,
		"/search/contact": contactSearch,
		"/search/contact/:id": contactSearch,
		"/settings": settings,
		"/settings/:folder": settings,
		"/settings/:folder/:id": settings,
	}
}

export function getPathBases(): Array<string> {
	const paths = Object.keys(applicationPaths({} as any))
	const uniquePathBases = new Set(paths.map((path) => path.split("/")[1]))
	return Array.from(uniquePathBases)
}
