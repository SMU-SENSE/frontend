import { apiConfig, apiRequest } from './client'
import type { RoutineStatus } from '../lib/routinePlanner'

export interface RoutineRecord {
  id:number
  routineId:number|null
  date:string
  title:string
  timeOfDay:string
  status:RoutineStatus
  note:string
  updatedAt:string
}
export interface RoutineDayData {
  date:string
  links:{routineId:number;cardId:number}[]
  records:RoutineRecord[]
  usage:{cardId:number;count:number}[]
}
export interface RoutineSummaryDay {
  date:string
  usageCount:number
  tried:number
  changed:number
  rested:number
}
export interface RoutineActivitySummary {
  days:RoutineSummaryDay[]
  totals:{
    usageTotal:number
    tried:number
    changed:number
    rested:number
    totalRecords:number
    activeRoutines:number
    linkedCardsCount:number
  }
  timezone:'Asia/Seoul'
}

// The independent Worker owns these extensions. External team backends keep
// the original routine API until the integration contract is agreed.
export const routinePlannerAvailable = !apiConfig.useMockApi && apiConfig.baseUrl===''
const base=(userId:number)=>`/api/v1/me/aac-users/${userId}/care-planning/routines`
export const routinePlannerApi={
  day:(userId:number,date:string)=>apiRequest<RoutineDayData>(base(userId)+'?date='+encodeURIComponent(date)),
  summary:(userId:number,days=14)=>apiRequest<RoutineActivitySummary>(base(userId)+'/summary?days='+encodeURIComponent(String(days))),
  cards:(userId:number,routineId:number,cardIds:number[])=>apiRequest<{routineId:number;cardIds:number[]}>(base(userId)+'/'+routineId+'/cards',{method:'PUT',body:{cardIds}}),
  record:(userId:number,routineId:number,date:string,status:RoutineStatus,note:string)=>apiRequest(base(userId)+'/'+routineId+'/record',{method:'PUT',body:{date,status,note}}),
  removeRecord:(userId:number,recordId:number)=>apiRequest<void>(base(userId)+'/records/'+recordId,{method:'DELETE'}),
}
