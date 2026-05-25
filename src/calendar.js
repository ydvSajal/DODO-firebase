// Custom Mini Monthly Calendar Widget for View 2

let currentDate = new Date(); // Tracks the displayed month/year
let selectedDateStr = '';      // Tracks the selected date filter ('YYYY-MM-DD')
let activeTasks = [];          // Caches tasks for rendering highlights
let onDateSelectedCallback = null;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

export const calendar = {
  init: (onDateSelected) => {
    onDateSelectedCallback = onDateSelected;

    // Bind event listeners for navigation
    const prevBtn = document.getElementById('cal-prev-month');
    const nextBtn = document.getElementById('cal-next-month');
    const todayBtn = document.getElementById('cal-today-btn');

    if (prevBtn) {
      prevBtn.onclick = () => {
        currentDate.setMonth(currentDate.getMonth() - 1);
        calendar.render(activeTasks, selectedDateStr);
      };
    }

    if (nextBtn) {
      nextBtn.onclick = () => {
        currentDate.setMonth(currentDate.getMonth() + 1);
        calendar.render(activeTasks, selectedDateStr);
      };
    }

    if (todayBtn) {
      todayBtn.onclick = () => {
        currentDate = new Date();
        const todayStr = calendar.formatDateString(currentDate);
        // If today is already selected, unselect it, otherwise select it
        const newSelection = selectedDateStr === todayStr ? '' : todayStr;
        selectedDateStr = newSelection;
        if (onDateSelectedCallback) {
          onDateSelectedCallback(newSelection);
        }
        calendar.render(activeTasks, newSelection);
      };
    }
  },

  // Renders the calendar days grid
  render: (tasks, selectedDate = '') => {
    activeTasks = tasks || [];
    selectedDateStr = selectedDate;

    const daysGrid = document.getElementById('calendar-days-grid');
    const monthTitle = document.getElementById('cal-month-title');
    if (!daysGrid || !monthTitle) return;

    daysGrid.innerHTML = '';

    const year = currentDate.getFullYear();
    const month = currentDate.getMonth(); // 0-indexed

    // Update Header
    monthTitle.innerText = `${MONTH_NAMES[month]} ${year}`;

    // Get first day of the month and total days
    // Day of week: Sunday = 0, Monday = 1 ... Saturday = 6
    const firstDayIndex = new Date(year, month, 1).getDay();
    // Convert Sunday = 0 to Monday-start index (Monday=0, Tuesday=1 ... Sunday=6)
    const mondayStartFirstDay = firstDayIndex === 0 ? 6 : firstDayIndex - 1;

    const totalDays = new Date(year, month + 1, 0).getDate();

    // Today's date string for highlight
    const today = new Date();
    const todayStr = calendar.formatDateString(today);

    // 1. Render empty cells for padding
    for (let i = 0; i < mondayStartFirstDay; i++) {
      const emptyCell = document.createElement('div');
      emptyCell.className = 'cal-day-cell empty-cell';
      daysGrid.appendChild(emptyCell);
    }

    // 2. Render actual day cells
    for (let day = 1; day <= totalDays; day++) {
      const cellDate = new Date(year, month, day);
      const cellDateStr = calendar.formatDateString(cellDate);

      const cell = document.createElement('div');
      cell.className = 'cal-day-cell';
      cell.innerText = day;
      cell.dataset.date = cellDateStr;

      // Highlight Today
      if (cellDateStr === todayStr) {
        cell.classList.add('today-cell');
      }

      // Highlight Selected Date Filter
      if (cellDateStr === selectedDateStr) {
        cell.classList.add('selected-cell');
      }

      // Check if this day has any active tasks
      const dayHasTasks = activeTasks.some(task => {
        return !task.completed && task.dueDate === cellDateStr;
      });

      if (dayHasTasks) {
        cell.classList.add('has-tasks-cell');
      }

      // Click Handler
      cell.onclick = () => {
        // Toggle date selection
        const clickedDate = cell.dataset.date;
        const newSelection = selectedDateStr === clickedDate ? '' : clickedDate;
        selectedDateStr = newSelection;
        
        if (onDateSelectedCallback) {
          onDateSelectedCallback(newSelection);
        }
        
        calendar.render(activeTasks, newSelection);
      };

      daysGrid.appendChild(cell);
    }
  },

  // Helper to format Date object into YYYY-MM-DD
  formatDateString: (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },

  // Resets the month pointer to current month
  resetMonth: () => {
    currentDate = new Date();
  }
};
