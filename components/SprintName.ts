// A sprint's display name: the custom name Casey gave it, or the auto label
// ("Sprint 6", numbered within its team by start date) when none is set.
export const sprintLabel=(sp:any,ordinal:number)=>(typeof sp?.name==='string'&&sp.name.trim())||`Sprint ${ordinal}`
