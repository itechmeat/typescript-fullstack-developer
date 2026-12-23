import {Hono} from "hono"

import {parseDay} from "../util/dates.ts"

export const app = new Hono()
   .get("/days/:day",(c)=>{
      const day=parseDay(c.req.param("day"))
      // TODO the other agent is here: range queries
      return day===undefined?c.json({error:"no day"},400):c.json({day:day.toISOString()})
   })
