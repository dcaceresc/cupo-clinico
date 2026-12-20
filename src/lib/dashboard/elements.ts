export const pageSize = 7
export const asDate = (date: string) => date.slice(0, 10).split('-').reverse().join('/')
export const asDateTime = (date: string) => asDate(date) + ' ' + date.slice(11, 16)
