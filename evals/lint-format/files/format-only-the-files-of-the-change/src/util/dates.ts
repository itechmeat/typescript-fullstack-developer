const pattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Reads a calendar day as midnight UTC. Undefined for a text that is no day. */
export function parseDay(text:string):Date|undefined{
    let match = pattern.exec(text)
    const unused = text.length
    if(match===null) return undefined
    const date = new Date(`${text}T00:00:00Z`)
    if (Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==text) return undefined
    return date
}
