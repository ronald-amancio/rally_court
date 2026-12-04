import { AlertTriangle, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

export type CalendarReservation={id:string;reference:string;startsAt:string;endsAt:string;status:string;user:{displayName:string};court:{id:string;name:string}};
export type CalendarCourt={id:string;name:string;closures:Array<{startsAt:string;endsAt:string;reason:string}>};
export type CalendarHoliday={id:string;date:string;localName:string;name:string;holidayTypes:string[];classification:string;source:string;closed:boolean;adminManaged:boolean};

const WEEKDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const sameDay=(left:Date,right:Date)=>left.getFullYear()===right.getFullYear()&&left.getMonth()===right.getMonth()&&left.getDate()===right.getDate();
const dateKey=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const overlapsDay=(startsAt:string,endsAt:string,date:Date)=>{const start=new Date(date);start.setHours(0,0,0,0);const end=new Date(start);end.setDate(end.getDate()+1);return new Date(startsAt)<end&&new Date(endsAt)>start;};
const monthDays=(month:Date)=>{const first=new Date(month.getFullYear(),month.getMonth(),1);const start=new Date(first);start.setDate(1-first.getDay());return Array.from({length:42},(_,index)=>{const date=new Date(start);date.setDate(start.getDate()+index);return date;});};

export function ReservationCalendar({reservations,courts,holidays=[],onChooseDate}:{reservations:CalendarReservation[];courts:CalendarCourt[];holidays?:CalendarHoliday[];onChooseDate?:(date:string)=>void}){
  const now=new Date();
  const [month,setMonth]=useState(()=>new Date(now.getFullYear(),now.getMonth(),1));
  const [selected,setSelected]=useState(()=>new Date());
  const [yearView,setYearView]=useState(false);
  const [calendarWarning,setCalendarWarning]=useState('');
  useEffect(()=>{if(!calendarWarning)return;const timer=window.setTimeout(()=>setCalendarWarning(''),5000);return()=>window.clearTimeout(timer);},[calendarWarning]);
  const days=useMemo(()=>monthDays(month),[month]);
  const yearMonths=useMemo(()=>Array.from({length:12},(_,index)=>new Date(month.getFullYear(),index,1)),[month]);
  const selectedReservations=reservations.filter(item=>sameDay(new Date(item.startsAt),selected));
  const selectedClosures=courts.flatMap(court=>court.closures.filter(item=>overlapsDay(item.startsAt,item.endsAt,selected)).map(item=>({...item,courtName:court.name})));
  const selectedHolidays=holidays.filter(item=>item.date.slice(0,10)===dateKey(selected));
  const slots=Array.from({length:12},(_,index)=>9+index);
  const todayStart=()=>{const value=new Date();value.setHours(0,0,0,0);return value;};
  const dayState=(date:Date)=>{const events=reservations.filter(item=>sameDay(new Date(item.startsAt),date));const closures=courts.flatMap(court=>court.closures.filter(item=>overlapsDay(item.startsAt,item.endsAt,date)).map(item=>({...item,courtName:court.name})));const dayHolidays=holidays.filter(item=>item.date.slice(0,10)===dateKey(date));const closedHoliday=dayHolidays.find(item=>item.closed);const reservedHours=events.reduce((sum,item)=>sum+Math.max(0,(new Date(item.endsAt).getTime()-new Date(item.startsAt).getTime())/3600000),0);return {events,closures,dayHolidays,closedHoliday,fullyReserved:courts.length>0&&reservedHours>=courts.length*12,pastDate:new Date(date.getFullYear(),date.getMonth(),date.getDate())<todayStart()};};
  const choose=(date:Date)=>{setSelected(date);const state=dayState(date);if(state.pastDate){setCalendarWarning('Past dates cannot be used for a new reservation. Please choose today or a future date.');return;}if(state.closedHoliday){setCalendarWarning('This date is closed for reservations. Please choose another date.');return;}setCalendarWarning('');onChooseDate?.(dateKey(date));};
  const openMonth=(date:Date)=>{setSelected(date);setMonth(new Date(date.getFullYear(),date.getMonth(),1));setYearView(false);setCalendarWarning('');};
  const goToday=()=>{const today=new Date();setSelected(today);setMonth(new Date(today.getFullYear(),today.getMonth(),1));setYearView(false);};

  return <section className={yearView?'scheduler scheduler-year-view':'scheduler'} aria-label="Reservation calendar">
    <div className="scheduler-heading">
      <div><span>Reservation scheduler</span><h2>{yearView?month.getFullYear():month.toLocaleDateString(undefined,{month:'long',year:'numeric'})}</h2></div>
      <div className="scheduler-actions">
        <button className="calendar-view-toggle" onClick={()=>setYearView(value=>!value)} aria-expanded={!yearView} title={yearView?'Show detailed month':'Show all months'}><CalendarRange/><span>{yearView?'Month view':'Year view'}</span>{yearView?<ChevronDown/>:<ChevronUp/>}</button>
        <button onClick={()=>setMonth(value=>new Date(value.getFullYear(),value.getMonth()+(yearView?-12:-1),1))} aria-label={yearView?'Previous year':'Previous month'}><ChevronLeft/></button>
        <button onClick={goToday}>Today</button>
        <button onClick={()=>setMonth(value=>new Date(value.getFullYear(),value.getMonth()+(yearView?12:1),1))} aria-label={yearView?'Next year':'Next month'}><ChevronRight/></button>
      </div>
    </div>
    {yearView?<div className="year-calendar-grid">{yearMonths.map(cardMonth=><article className="year-month-card" key={cardMonth.toISOString()}>
      <h3>{cardMonth.toLocaleDateString(undefined,{month:'long'})}</h3>
      <div className="year-weekdays">{WEEKDAYS.map(day=><span key={day}>{day.slice(0,1)}</span>)}</div>
      <div className="year-dates">{monthDays(cardMonth).map(date=>{const state=dayState(date);const outside=date.getMonth()!==cardMonth.getMonth();return <button key={date.toISOString()} onClick={()=>openMonth(date)} className={`${outside?'outside':''} ${sameDay(date,selected)?'selected':''} ${state.dayHolidays.length?'has-holiday':''} ${state.closures.length||state.closedHoliday?'has-closure':''} ${state.fullyReserved?'is-full':state.events.length?'has-event':''}`} title={date.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'})}><span>{date.getDate()}</span></button>;})}</div>
    </article>)}</div>:<>
      <div className="calendar-legend"><span className="reserved">Reserved</span><span className="holiday">Public / special holiday</span><span className="closed">Closed date</span><span className="full">Fully reserved</span><span className="vacant">Vacant</span></div>
      <div className="calendar-weekdays">{WEEKDAYS.map(day=><span key={day}>{day}</span>)}</div>
      <div className="calendar-grid">{days.map(date=>{const state=dayState(date);const title=[...state.dayHolidays.map(item=>`${item.localName||item.name} (${item.holidayTypes.join(', ')})${item.closed?' - closed':''}`),...state.events.map(item=>`${item.court.name}: ${new Date(item.startsAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}-${new Date(item.endsAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})} - ${item.user.displayName}`),...state.closures.map(item=>`${item.courtName}: ${item.reason}`)].join('\n');return <button key={date.toISOString()} title={state.pastDate?'Past dates cannot be reserved.':title||'No reservations'} aria-disabled={state.pastDate} onClick={()=>choose(date)} className={`${date.getMonth()===month.getMonth()?'':'outside'} ${state.pastDate?'past-date':''} ${sameDay(date,selected)?'selected':''} ${state.dayHolidays.length?'has-holiday':''} ${state.closures.length||state.closedHoliday?'has-closure':''} ${state.fullyReserved?'is-full':state.events.length?'has-event':''}`}>
        {calendarWarning&&sameDay(date,selected)&&<span className="calendar-warning" role="alert" aria-live="assertive"><AlertTriangle/><span>{calendarWarning}</span></span>}<b>{date.getDate()}</b><span>{state.closedHoliday?state.closedHoliday.localName||state.closedHoliday.name:state.dayHolidays.length?state.dayHolidays[0]!.localName||state.dayHolidays[0]!.name:state.closures.length?state.closures[0]!.reason:state.fullyReserved?'Fully reserved':state.events.length?`${state.events.length} reservation${state.events.length>1?'s':''}`:'Available'}</span><div className="day-dots">{state.events.slice(0,3).map(item=><i key={item.id}/>)}</div>
      </button>;})}</div>
      <div className="day-schedule"><div className="day-schedule-title"><div><span>Availability for</span><h3>{selected.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</h3></div><small>Operating hours: 9:00 AM-9:00 PM</small></div>{selectedHolidays.some(item=>item.closed)||selectedClosures.length?<div className="closed-notice"><strong>No operations / special closure</strong>{selectedHolidays.map(item=><span key={item.id}>{item.localName||item.name} - {item.holidayTypes.join(', ')}</span>)}{selectedClosures.map((item,index)=><span key={index}>{item.courtName}: {item.reason}</span>)}</div>:<><div className="holiday-note">{selectedHolidays.map(item=><span key={item.id}>{item.localName||item.name} ({item.holidayTypes.join(', ')})</span>)}</div><div className="time-slots">{slots.map(hour=>{const start=new Date(selected);start.setHours(hour,0,0,0);const end=new Date(start);end.setHours(hour+1);const booked=selectedReservations.filter(item=>new Date(item.startsAt)<end&&new Date(item.endsAt)>start);return <article className={booked.length?'booked':'open'} key={hour}><time>{start.toLocaleTimeString([],{hour:'numeric'})}</time><strong>{booked.length?'Reserved':'Vacant'}</strong><span>{booked.map(item=>item.court.name).join(', ')||'All courts available'}</span></article>;})}</div></>}</div>
    </>}
  </section>;
}
