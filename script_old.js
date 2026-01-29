// Инициализация состояния приложения
let appState = {
    totalPoints: 0,
    history: [],
    savedDays: {},
    adminMultipliers: {},
    pendingApprovals: [],
    currentDate: new Date().toISOString().split('T')[0],
    lastRandomMultiplierDate: null,
    currentUser: null
};

// Проверка аутентификации пользователя
async function checkAuth() {
    try {
        const { success, data: session } = await authAPI.getSession();
        if (success && session) {
            const userEmail = session.user?.email || 'Пользователь';
            document.getElementById('userEmail').textContent = userEmail;
            document.querySelector('.user-section').style.display = 'flex';
            return true;
        } else {
            window.location.href = 'login.html';
            return false;
        }
    } catch (error) {
        console.error('Auth check error:', error);
        window.location.href = 'login.html';
        return false;
    }
}

// Выход из системы
async function handleLogout() {
    try {
        await authAPI.signOut();
        window.location.href = 'login.html';
    } catch (error) {
        console.error('Logout error:', error);
    }
}

// Загрузка состояния из localStorage
function loadState() {
    const savedState = localStorage.getItem('appState');
    if (savedState) {
        try {
            const parsed = JSON.parse(savedState);
            Object.assign(appState, parsed);
        } catch (e) {
            console.error('Failed to parse saved state', e);
        }
    }
    
    // Load users separately
    const savedUsers = localStorage.getItem('users');
    if (savedUsers) {
        try {
            appState.users = JSON.parse(savedUsers);
        } catch (e) {
            console.error('Failed to parse users', e);
        }
    }
}

// Сохранение состояния в localStorage
function saveState() {
    localStorage.setItem('appState', JSON.stringify({
        ...appState,
        users: undefined // Don't save users in appState, they're stored separately
    }));
    
    // Save users separately
    localStorage.setItem('users', JSON.stringify(appState.users));
}

// Update points display
function updatePointsDisplay() {
    const pointsDisplay = document.getElementById('totalPoints');
    if (pointsDisplay) {
        pointsDisplay.textContent = appState.totalPoints;
    }
}

// Инициализация при загрузке страницы
document.addEventListener('DOMContentLoaded', async () => {
    // Проверяем аутентификацию
    const isAuthenticated = await checkAuth();
    if (!isAuthenticated) return;
    
    // Настраиваем кнопку выхода
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);
    
    // Загружаем данные пользователя
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
            appState = {
                ...appState,
                currentUser: session.user,
                totalPoints: 0 // You'll need to load this from your database
            };
            updatePointsDisplay();
            
            // Load user-specific data here
            await loadUserData(session.user.id);
        }
    } catch (error) {
        console.error('Error loading user data:', error);
    }
    
    // Load state
    loadState();

    // Initialize tabs
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabContents = document.querySelectorAll('.tab-content');
    
    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            tabButtons.forEach(btn => btn.classList.remove('active'));
            tabContents.forEach(content => content.classList.remove('active'));
            
            button.classList.add('active');
            const tabId = button.getAttribute('data-tab');
            document.getElementById(tabId).classList.add('active');

            // If admin tab is clicked, render admin panel
            if (tabId === 'admin-tab') {
                renderAdminPanel();
            }
        });
    });

    // Set default active tab
    const todayTab = document.querySelector('[data-tab="daily-tab"]');
    if (todayTab) todayTab.click();
    
    // Render initial UI
    renderDailyTasks();
    updatePointsDisplay();
    renderHistory();
    
    // Add logout button
    const header = document.querySelector('header');
    if (header && !document.getElementById('logoutBtn')) {
        const logoutBtn = document.createElement('button');
        logoutBtn.id = 'logoutBtn';
        logoutBtn.textContent = `Выйти (${appState.currentUser.username}${appState.currentUser.isAdmin ? ', Админ' : ''})`;
        logoutBtn.style.position = 'absolute';
        logoutBtn.style.top = '1rem';
        logoutBtn.style.right = '1rem';
        logoutBtn.style.padding = '0.5rem 1rem';
        logoutBtn.style.background = '#f44336';
        logoutBtn.style.color = 'white';
        logoutBtn.style.border = 'none';
        logoutBtn.style.borderRadius = '4px';
        logoutBtn.style.cursor = 'pointer';
        logoutBtn.addEventListener('click', () => {
            window.supabase.auth.signOut();
        });
        header.appendChild(logoutBtn);
    }

    // Отрисовываем задачи и обновляем отображение
    renderDailyTasks();
    updatePointsDisplay();
    renderHistory();
    
    // Применяем случайные множители при первом открытии
    applyRandomMultipliers();
    
    // Добавляем event delegation для динамических элементов
    document.addEventListener('click', (e) => {
        // Handle task complete buttons
        if (e.target.matches('.task-complete-btn') || e.target.closest('.task-complete-btn')) {
            const button = e.target.matches('.task-complete-btn') ? e.target : e.target.closest('.task-complete-btn');
            handleTaskComplete({ target: button });
        }
        // Handle save day button
        else if (e.target.matches('#saveDayBtn') || e.target.closest('#saveDayBtn')) {
            saveDay();
        }
        // Handle tab buttons
        else if (e.target.matches('.tab-button') || e.target.closest('.tab-button')) {
            const button = e.target.matches('.tab-button') ? e.target : e.target.closest('.tab-button');
            const tabId = button.getAttribute('data-tab');
            if (tabId) {
                // Remove active class from all tabs and buttons
                document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
                
                // Add active class to clicked button and corresponding tab
                button.classList.add('active');
                document.getElementById(tabId)?.classList.add('active');
            }
        }
    });
});

// Отрисовка ежедневных задач
function renderDailyTasks() {
    const dailyTasks = document.getElementById('dailyTasks');
    if (!dailyTasks) return;
    
    dailyTasks.innerHTML = '';
    
    // Создаем контейнер для задач
    const tasksContainer = document.createElement('div');
    tasksContainer.className = 'tasks-container';
    
    // Группируем задачи по категориям
    const tasksByCategory = {};
    tasks.forEach(task => {
        if (!tasksByCategory[task.category]) {
            tasksByCategory[task.category] = [];
        }
        tasksByCategory[task.category].push(task);
    });
    
    // Отрисовываем задачи по категориям
    for (const [category, categoryTasks] of Object.entries(tasksByCategory)) {
        const categoryElement = document.createElement('div');
        categoryElement.className = 'task-category';
        categoryElement.innerHTML = `<h3>${category}</h3>`;
        
        const tasksList = document.createElement('div');
        tasksList.className = 'tasks-list';
        
        categoryTasks.forEach(task => {
            const taskElement = document.createElement('div');
            taskElement.className = 'daily-task-item';
            
            // Проверяем, есть ли уже выполнение для этой задачи сегодня
            const taskCompletion = appState.dailyData?.tasks?.[task.id] || { completed: 0 };
            const isCompleted = taskCompletion.completed > 0;
            
            // Создаем элемент задачи
            taskElement.innerHTML = `
                <div class="task-info">
                    <span class="task-name">${task.name}</span>
                    <span class="task-points">${task.points} pts</span>
                </div>
                <div class="task-selector">
                    <select class="task-count-select" id="count-${task.id}">
                        ${generateCountOptions(task, taskCompletion.completed)}
                    </select>
                    <button class="task-complete-btn" data-task-id="${task.id}">Выполнить</button>
                </div>
            `;
            
            tasksList.appendChild(taskElement);
        });
        
        categoryElement.appendChild(tasksList);
        tasksContainer.appendChild(categoryElement);
    }
    
    dailyTasks.appendChild(tasksContainer);
    
    // Добавляем обработчики событий для кнопок выполнения
    document.querySelectorAll('.task-complete-btn').forEach(button => {
        button.addEventListener('click', handleTaskComplete);
    });
    
    // Обновляем сводку за день
    updateDailySummary();
}

// Генерация опций для выбора количества выполнений
function generateCountOptions(task, currentCount) {
    let options = '';
    const maxCount = task.type === 'unlimited' ? 10 : task.limit;
    
    for (let i = 0; i <= maxCount; i++) {
        const selected = i === currentCount ? 'selected' : '';
        options += `<option value="${i}" ${selected}>${i}</option>`;
    }
    
    // Добавляем опцию для ввода произвольного количества
    if (task.type === 'unlimited' && currentCount > maxCount) {
        options += `<option value="${currentCount}" selected>${currentCount} (другое)</option>`;
    } else if (task.type === 'unlimited') {
        options += '<option value="custom">Другое...</option>';
    }
    
    return options;
}

// Обработка выполнения задачи
function handleTaskComplete(e) {
    const taskId = parseInt(e.target.getAttribute('data-task-id'));
    const countSelect = document.getElementById(`count-${taskId}`);
    let count = parseInt(countSelect.value);
    
    // Проверяем, нужно ли показать поле для ввода произвольного количества
    if (countSelect.value === 'custom') {
        const customCount = prompt('Введите количество выполнений:');
        if (customCount === null) return; // Пользователь отменил ввод
        
        count = parseInt(customCount);
        if (isNaN(count) || count < 0) {
            showNotification('Пожалуйста, введите корректное число', 'error');
            return;
        }
        
        // Обновляем выпадающий список
        const task = tasks.find(t => t.id === taskId);
        if (task) {
            countSelect.innerHTML = generateCountOptions(task, count);
            countSelect.value = count;
        }
    }
    
    // Сохраняем выполнение задачи
    if (!appState.dailyData) {
        appState.dailyData = {
            date: appState.currentDate,
            tasks: {}
        };
    }
    
    appState.dailyData.tasks[taskId] = {
        count: count,
        completed: count,
        completedAt: new Date().toISOString()
    };
    
    // Показываем уведомление
    const task = tasks.find(t => t.id === taskId);
    if (task) {
        showNotification(`Задача "${task.name}" выполнена ${count} раз(а)`, 'success');
    }
    
    // Обновляем отображение
    renderDailyTasks();
    updatePointsDisplay();
}

// Форматирование даты
function formatDate(dateString) {
    const options = { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' };
    return new Date(dateString).toLocaleDateString('ru-RU', options);
}

// Обновление отображения общего количества очков
function updatePointsDisplay() {
    const pointsDisplay = document.getElementById('pointsValue');
    if (pointsDisplay) {
        pointsDisplay.textContent = appState.totalPoints.toFixed(1);
    }
}

// Показ админ-панели
function showAdminPanel() {
    const password = prompt('Введите пароль админа:');
    if (password !== 'admin123') { // Замените на ваш пароль
        showNotification('Неверный пароль!', 'error');
        return;
    }
    
    // Создаем модальное окно
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.id = 'adminModal';
    
    // Содержимое модального окна
    modal.innerHTML = `
        <div class="modal-content">
            <div class="modal-header">
                <h2>🛠️ Админ панель</h2>
                <button class="close-btn" onclick="closeAdminPanel()">×</button>
            </div>
            <div class="modal-body">
                <div class="admin-section">
                    <h3>Управление множителями</h3>
                    <div class="form-group">
                        <label for="adminTaskSelect">Выберите задачу:</label>
                        <select id="adminTaskSelect" class="form-control">
                            <option value="">Выберите задачу</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="adminMultiplierSelect">Множитель:</label>
                        <select id="adminMultiplierSelect" class="form-control">
                            <option value="1.5">x1.5</option>
                            <option value="2">x2</option>
                            <option value="3">x3</option>
                            <option value="5">x5</option>
                            <option value="10">x10</option>
                        </select>
                    </div>
                    <button id="applyAdminMultiplier" class="btn btn-primary">Применить множитель</button>
                    
                    <div class="current-multipliers">
                        <h4>Текущие множители:</h4>
                        <div id="currentAdminMultipliers"></div>
                    </div>
                </div>
                
                <div class="admin-section">
                    <h3>Ожидающие подтверждения</h3>
                    <div id="pendingConfirmations">
                        <!-- Сюда будут добавлены ожидающие подтверждения -->
                    </div>
                </div>
                
                <div class="admin-section">
                    <h3>Статистика системы</h3>
                    <div id="systemStats">
                        <!-- Сюда будет добавлена статистика -->
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // Добавляем модальное окно на страницу
    document.body.appendChild(modal);
    
    // Отрисовываем содержимое админ-панели
    renderAdminPanel();
    
    // Добавляем обработчик закрытия по клику вне модального окна
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeAdminPanel();
        }
    });
}

// Отрисовка админ панели
function renderAdminPanel() {
    const adminTaskSelect = document.getElementById('adminTaskSelect');
    const currentAdminMultipliers = document.getElementById('currentAdminMultipliers');
    const systemStats = document.getElementById('systemStats');
    const pendingConfirmations = document.getElementById('pendingConfirmations');
    
    // Заполняем список задач
    if (adminTaskSelect) {
        adminTaskSelect.innerHTML = '<option value="">Выберите задачу</option>' +
            tasks.filter(t => t.type !== 'unlimited').map(task => 
                `<option value="${task.id}">${task.name} (${task.points} pts)</option>`
            ).join('');
    }
    
    // Показываем текущие админские множители
    if (currentAdminMultipliers) {
        if (Object.keys(appState.adminMultipliers).length === 0) {
            currentAdminMultipliers.innerHTML = '<p style="color: #666;">Нет активных админских множителей</p>';
        } else {
            currentAdminMultipliers.innerHTML = Object.entries(appState.adminMultipliers).map(([taskId, multiplier]) => {
                const task = tasks.find(t => t.id === parseInt(taskId));
                return task ? `
                    <div class="admin-multiplier-item">
                        <strong>${task.name}</strong>: x${multiplier}
                        <button class="remove-admin-btn" onclick="removeAdminMultiplier(${taskId})">❌</button>
                    </div>
                ` : '';
            }).join('');
        }
    }
    
    // Показываем статистику системы
    if (systemStats) {
        const totalTasks = tasks.length;
        const unlimitedTasks = tasks.filter(t => t.type === 'unlimited').length;
        const limitedTasks = totalTasks - unlimitedTasks;
        const savedDaysCount = Object.keys(appState.savedDays).length;
        const today = new Date().toISOString().split('T')[0];
        const hasRandomToday = appState.lastRandomMultiplierDate === today;
        
        systemStats.innerHTML = `
            <div class="stat-item">
                <span class="stat-label">Всего задач:</span>
                <span class="stat-value">${totalTasks}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">Безлимитные:</span>
                <span class="stat-value">${unlimitedTasks}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">С лимитами:</span>
                <span class="stat-value">${limitedTasks}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">Сохранено дней:</span>
                <span class="stat-value">${savedDaysCount}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">Случайные множители сегодня:</span>
                <span class="stat-value">${hasRandomToday ? '✅ Получены' : '❌ Не получены'}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">Активных админских множителей:</span>
                <span class="stat-value">${Object.keys(appState.adminMultipliers).length}</span>
            </div>
        `;
    }
    
    // Показываем ожидающие подтверждения декларации
    if (pendingConfirmations) {
        if (appState.pendingDeclarations.length === 0) {
            pendingConfirmations.innerHTML = '<p style="color: #666;">Нет ожидающих подтверждения деклараций</p>';
        } else {
            pendingConfirmations.innerHTML = appState.pendingDeclarations.map(declaration => {
                const taskCount = Object.keys(declaration.tasks).length;
                return `
                    <div class="pending-declaration">
                        <div class="declaration-header">
                            <strong>📋 Декларация от ${declaration.date}</strong>
                            <span class="declaration-points">${declaration.totalPoints.toFixed(1)} pts</span>
                        </div>
                        <div class="declaration-tasks">
                            ${taskCount} задач выполнено
                        </div>
                        <div class="declaration-actions">
                            <button class="approve-btn" onclick="approveDeclaration(${declaration.id})">✅ Подтвердить</button>
                            <button class="reject-btn" onclick="rejectDeclaration(${declaration.id})">❌ Отклонить</button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }
    
    // Добавляем обработчик для кнопки применения множителя
    const applyBtn = document.getElementById('applyAdminMultiplier');
    if (applyBtn) {
        applyBtn.onclick = applyAdminMultiplier;
    }
}

// Подтверждение декларации
function approveDeclaration(declarationId) {
    const declarationIndex = appState.pendingDeclarations.findIndex(d => d.id === declarationId);
    if (declarationIndex === -1) return;
    
    const declaration = appState.pendingDeclarations[declarationIndex];
    
    // Добавляем поинты к общему балансу
    appState.totalPoints += declaration.totalPoints;
    
    // Сохраняем день
    appState.savedDays[declaration.date] = declaration.totalPoints;
    appState.savedDays[declaration.date].savedAt = new Date().toLocaleString('ru-RU');
    
    // Добавляем в историю
    appState.history.unshift({
        date: declaration.date,
        description: `Задачи выполнены`,
        amount: declaration.totalPoints,
        type: 'positive'
    });
    
    // Добавляем выполнения задач в историю лимитов
    Object.entries(declaration.tasks).forEach(([taskId, taskData]) => {
        addTaskCompletion(parseInt(taskId), declaration.date, taskData.count);
    });
    
    // Удаляем из ожидающих
    appState.pendingDeclarations.splice(declarationIndex, 1);
    
    saveState();
    updatePointsDisplay();
    renderHistory();
    renderAdminPanel();
    
    showNotification(`✅ Декларация от ${declaration.date} подтверждена! Добавлено ${declaration.totalPoints.toFixed(1)} поинтов`);
}

// Отклонение декларации
function rejectDeclaration(declarationId) {
    const declarationIndex = appState.pendingDeclarations.findIndex(d => d.id === declarationId);
    if (declarationIndex === -1) return;
    
    const declaration = appState.pendingDeclarations[declarationIndex];
    
    // Удаляем из ожидающих
    appState.pendingDeclarations.splice(declarationIndex, 1);
    
    saveState();
    renderAdminPanel();
    
    showNotification(`❌ Декларация от ${declaration.date} отклонена`);
}

// Применение админского множителя
function applyAdminMultiplier() {
    const taskId = parseInt(document.getElementById('adminTaskSelect').value);
    const multiplier = parseFloat(document.getElementById('adminMultiplierSelect').value);
    
    if (!taskId) {
        showNotification('Выберите задачу!', 'warning');
        return;
    }
    
    appState.adminMultipliers[taskId] = multiplier;
    saveState();
    
    const task = tasks.find(t => t.id === taskId);
    showNotification(`🛠️ Админ: Applied x${multiplier} to "${task.name}"`);
    
    // Показываем уведомление в текущих задачах
    showAdminNotification(task.name, multiplier);
    
    // Обновляем отображения
    renderAdminPanel();
    renderDailyTasks();
    updateDailySummary();
}

// Удаление админского множителя
function removeAdminMultiplier(taskId) {
    delete appState.adminMultipliers[taskId];
    saveState();
    showNotification('Админский множитель удален');
    
    // Обновляем отображения
    renderAdminPanel();
    renderDailyTasks();
    updateDailySummary();
}

// Закрытие админ-панели
function closeAdminPanel() {
    const modal = document.getElementById('adminModal');
    if (modal) {
        document.body.removeChild(modal);
    }
}

// Показ уведомления об админском множителе
function showAdminNotification(taskName, multiplier) {
    const notification = document.createElement('div');
    notification.className = 'admin-notification';
    notification.innerHTML = `
        <div class="admin-notification-content">
            <strong>🛠️ Админское уведомление!</strong><br>
            На задачу "${taskName}" установлен множитель x${multiplier}
        </div>
        <button class="admin-notification-close" onclick="this.parentElement.remove()">×</button>
    `;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
        if (notification.parentElement) {
            notification.parentElement.removeChild(notification);
        }
    }, 10000);
}

// Добавление выполнения задачи в историю лимитов
function addTaskCompletion(taskId, date, count) {
    const task = tasks.find(t => t.id === taskId);
    if (!task || task.type === 'unlimited') return;
    
    if (!appState.taskCompletions) {
        appState.taskCompletions = {};
    }
    
    if (!appState.taskCompletions[taskId]) {
        appState.taskCompletions[taskId] = [];
    }
    
    // Добавляем выполнение
    appState.taskCompletions[taskId].push({
        date: date,
        count: count
    });
    
    // Ограничиваем историю последними 30 днями
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    appState.taskCompletions[taskId] = appState.taskCompletions[taskId]
        .filter(entry => new Date(entry.date) >= thirtyDaysAgo);
    
    saveState();
}

// Применение случайных множителей
function applyRandomMultipliers() {
    const today = new Date().toISOString().split('T')[0];
    
    // Проверяем, не применялись ли сегодня случайные множители
    if (appState.lastRandomMultiplierDate === today) {
        return;
    }
    
    // Сбрасываем предыдущие случайные множители
    appState.randomMultipliers = {};
    
    // Выбираем случайные задачи для множителей
    const eligibleTasks = tasks.filter(task => task.type !== 'unlimited');
    const numMultipliers = Math.min(3, Math.floor(eligibleTasks.length / 3));
    
    // Перемешиваем массив и берем первые numMultipliers элементов
    const shuffledTasks = [...eligibleTasks].sort(() => 0.5 - Math.random());
    const selectedTasks = shuffledTasks.slice(0, numMultipliers);
    
    // Применяем случайные множители (от 1.5x до 3x)
    selectedTasks.forEach(task => {
        const multiplier = 1.5 + Math.random() * 1.5; // 1.5 - 3.0
        appState.randomMultipliers[task.id] = parseFloat(multiplier.toFixed(1));
    });
    
    // Обновляем дату последнего применения случайных множителей
    appState.lastRandomMultiplierDate = today;
    saveState();
    
    // Показываем уведомление о новых множителях
    if (selectedTasks.length > 0) {
        const taskList = selectedTasks.map(task => 
            `- ${task.name} (x${appState.randomMultipliers[task.id]})`
        ).join('<br>');
        
        showNotification(
            `🎉 Новые случайные множители на сегодня!<br><br>${taskList}`,
            'success',
            8000
        );
    }
}

// Инициализация приложения
function initApp() {
    // Проверяем, нужно ли применить случайные множители
    applyRandomMultipliers();
    
    // Инициализируем текущий день, если нужно
    if (!appState.dailyData || appState.dailyData.date !== appState.currentDate) {
        appState.dailyData = {
            date: appState.currentDate,
            tasks: {}
        };
        saveState();
    }
    
    // Инициализируем историю выполнения задач, если нужно
    if (!appState.taskCompletions) {
        appState.taskCompletions = {};
        saveState();
    }
}

// Запускаем инициализацию при загрузке
initApp();