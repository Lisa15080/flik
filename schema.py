"""One catalogue for validation, input controls, access masks and printing."""

import json

blocks = [
    "Квартира и дом",
    "Состояние и фотографии",
    "Собственники и документы",
    "Цена и мотивация",
    "Работа с клиентом и встречная покупка",
    "Переговоры и встречи",
]
statuses = "Черновик|Осмотр запланирован|Осмотр проведён|Переговоры|В работе|Выставлена на продажу|Покупатель найден|Сделка завершена|Отказ от сотрудничества|Архив".split(
    "|"
)
groups = {}


def group(b, key, label, s, add="", when=""):
    fields = {}
    for line in s.strip().split("\n"):
        code, title, *opts = line.split(":")
        typ, _, dep = (opts or ["text"])[0].partition("?")
        fields[code] = dict(label=title, type=typ or "text", dep=dep)
    groups[key] = dict(b=b, label=label, fields=fields, add=add, when=when)


group(
    0,
    "location",
    "Расположение",
    """city:Город
district:Район
metro:Ближайшее метро""",
)
group(
    0,
    "address",
    "Адрес",
    """street:Улица
house:Дом
building:Корпус""",
)
group(
    0,
    "private",
    "Данные осмотра",
    """flat:Номер квартиры
inspect:Дата осмотра:date
listing:Ссылка на объявление:url
publication:Дата публикации:date
source:Источник информации
received:Дата получения данных:date""",
)
group(
    0,
    "area",
    "Площадь",
    """area:Общая площадь, м²:num
living:Жилая площадь, м²:num
kitchen:Площадь кухни, м²:num""",
)
group(
    0,
    "main",
    "Характеристики объекта",
    """type:Тип недвижимости:Квартира|Комната|Дом|Участок|Таунхаус|Коммерческая
commercial:Вид коммерческой недвижимости:Офис|Помещение свободного назначения|Торговая площадь|Склад|Общепит|Производство|Автосервис|Здание|Бытовые услуги|Гараж|Арендный бизнес|Готовый бизнес|Коммерческая земля?type=Коммерческая
kind:Тип квартиры
format:Формат квартиры
rooms:Количество комнат:int?residential
floor:Этаж:int?built
floors:Этажность дома:int?built
ceiling:Высота потолков, м:num?built
end:Торцевая:yes?residential
corner:Угловая:yes?residential
layout:Комнаты:Изолированные|Смежные|Смешанные?residential
features:Особенности планировки:long
transport:Транспортная доступность:long
description:Описание для презентации:long""",
)
group(
    0,
    "house",
    "Дом и подъезд",
    """series:Серия дома:121|137|600.11|1-528КП|504|504Д|602|606|Общежитие|Индивидуальный проект|Хрущёвка|Брежневка|Сталинка|Ленинградская серия|121Т серия|97 серия|97 улучшенная серия
material:Материал:Панель|Кирпич|Монолит|Монолит-кирпич|Сборно-монолитный
year:Год постройки:int
lift:Лифт:yes
count:Количество лифтов:int?lift
type:Тип лифтов:*Пассажирский|Грузовой|Грузопассажирский?lift
liftState:Состояние лифта:state?lift
chute:Мусоропровод:yes
chuteState:Состояние мусоропровода:state?chute
entry:Состояние подъезда:state
yard:Состояние территории:state
extra:Дополнительные особенности:long""",
)
group(
    1,
    "repair",
    "Состояние и ремонт",
    """style:Ремонт:Без ремонта|Требуется капитальный ремонт|Косметический|Добротный|Современный|Дизайнерский
overall:Общее состояние:state
walls:Стены:state
floor:Пол:state
ceiling:Потолки:state
windows:Окна:state
doors:Двери:state
defect:Есть дефекты:yes
details:Описание дефектов:long?defect
extra:Особенности ремонта:long""",
)
group(
    1,
    "rooms",
    "Помещения",
    """type:Тип:Кухня|Гостиная|Спальня|Детская|Кабинет|Прихожая|Коридор|Гардеробная|Кладовая|Санузел|Балкон|Лоджия
name:Название
area:Площадь, м²:num
state:Состояние:state
features:Особенности:long
comment:Комментарий:long""",
    "помещение",
)
group(
    1,
    "bath",
    "Санузел и коммуникации",
    """type:Санузел:Раздельный|Совмещённый|Несколько санузлов
finish:Отделка:*Кафель|Покраска|Пластик
plumbing:Сантехника:Новая|Старая|Требует замены
pipes:Трубы:state
heat:Радиаторы:*Старые|Новые|Чугунные|Металлические
stove:Плита:Газовая|Электрическая|Индукционная""",
)
group(
    1,
    "extras",
    "Балкон, вид и перепланировка",
    """balcony:Балкон:yes
bsize:Площадь балкона, м²:num?balcony
loggia:Лоджия:yes
lsize:Площадь лоджии, м²:num?loggia
glass:Остекление:yes
storage:Кладовая:yes
change:Перепланировка:yes
legal:Узаконена:yes?change
time:Известны сроки узаконивания:yes?change
description:Описание перепланировки:long?change
view:Вид из окна:*Окна в окна|Во двор|На проезжую часть|На зелёную зону|Панорамный вид
furniture:Что остаётся в квартире:long""",
)
group(
    1,
    "items",
    "Мебель и техника",
    """name:Название
description:Описание:long
state:Состояние:state
stays:Остаётся после продажи:yes""",
    "позицию",
)
group(
    2,
    "owners",
    "Собственники и контакты",
    """role:Роль:Собственник|Контактное лицо|Представитель
name:ФИО
phone:Телефон:tel
alt:Дополнительный контакт
preferred:Способ связи:Звонки|Сообщения|Электронная почта
age:Возраст:int
share:Размер доли
year:Год приобретения:int
married:Приобреталась в браке:yes
consent:Нужно согласие супруга:yes
comment:Комментарий:long""",
    "собственника",
)
group(
    2,
    "legal",
    "Юридическая информация",
    """residents:Проживающих:int
owners:Собственников:int
kids:Детей:int
underage:Несовершеннолетних собственников:int
registered:Кто зарегистрирован:long
aware:Отсутствующие знают о продаже:yes
agree:Все согласны на продажу:yes
loan:Готовы продать в ипотеку:yes
mortgage:Действующая ипотека:yes
limits:Обременения:yes
extra:Юридические особенности:long""",
)
group(
    2,
    "docs",
    "Документы",
    """type:Основание права:Договор купли-продажи|Приватизация|Дарение|Наследство|Мена|Кооператив|Договор долевого участия
original:Есть оригинал:yes
copy:Есть копия:yes
comment:Комментарий:long""",
    "документ",
)
group(3, "price", "Стоимость", "price:Текущая стоимость, ₽:num")
group(
    3,
    "terms",
    "Условия продажи",
    """initial:Первоначальная цена, ₽:num
when:Когда определили цену
basis:На чём основана цена:long
market:Готов реагировать на рынок:Да|Нет|Не понимает|Неизвестно
buyer:Готов продать по рынку реальному покупателю:Да|Нет|Не понимает|Неизвестно
target:Приемлемая цена, ₽:num
discount:Возможный торг, ₽:num
final:Фактическая цена сделки, ₽:num
sold:Дата продажи:date""",
)
group(3, "minimum", "Минимальная цена", "min:Согласованный минимум, ₽:num")
group(
    3,
    "motivation",
    "Мотивация",
    """reasons:Причины продажи:*Покупка другой квартиры|Переезд|Расширение жилплощади|Уменьшение жилплощади|Раздел имущества|Финансовые причины|Продажа инвестиционного объекта
goal:Задача собственника:long
deadline:Срок решения
consequences:Что произойдёт при задержке:long
wait:Чего будет ждать, если не торопится
duration:Как давно в продаже
changed:Цена менялась:yes
why:Почему ещё не продана:long
adviser:С кем посоветуется
comment:Комментарий:long""",
)
group(
    4,
    "plans",
    "Планы покупки",
    """buy:Планируется встречная покупка:yes
count:Количество объектов:int?buy""",
)
group(
    4,
    "purchase",
    "Встречная покупка",
    """rooms:Количество комнат:int
area:Площадь, м²:num
type:Серия или тип дома
floor:Этаж и этажность
district:Район
metro:Станции метро
required:Обязательные требования:long
wish:Пожелания:long
seen:Какие объекты смотрели:long
like:Что понравилось
dislike:Что не понравилось
why:Почему не подошло
links:Ссылки на варианты:long
price:Бюджет, ₽:num
more:Нужна доплата:yes
min:Доплата от, ₽:num?more
max:Доплата до, ₽:num?more
sources:Источники:*Наличные|Ипотека|Кредит|Сертификат?more
bank:Банк:text?more
stage:Стадия заявки:text?more
comment:Комментарий:long""",
    "вариант",
    "plans",
)
group(
    4,
    "client",
    "Работа с клиентом",
    """experience:Был опыт сделок:yes
issues:Трудности самостоятельной продажи:long
agents:Работал с риелторами:yes
like:Что понравилось:long?agents
dislike:Что не понравилось:long?agents
difference:Чем квартира отличается от других:long
security:Безопасность сделки:long
visits:Безопасность просмотров:long
money:Безопасность расчётов:long
ads:Количество рекламных источников:int
platforms:Площадки
other:Как выйти на иногородних клиентов:long
loan:Готов работать с ипотекой сам:yes
capital:Материнский капитал:yes
military:Военная ипотека:yes
docs:Знает перечень документов:yes
deadlines:Соблюдёт сроки подготовки и действия:yes""",
)
group(
    5,
    "notes",
    "Внутренние заметки",
    """repair:Комментарий о ремонте:long
price:Комментарий о цене:long
impressions:Впечатления о клиенте:long
fears:Опасения:long
interest:Заинтересован в сотрудничестве:yes
contract:Готов к договору:yes
observations:Наблюдения:long
actions:Дальнейшие действия:long""",
)
group(
    5,
    "objections",
    "Возражения",
    """content:Возражение:long
cause:Предполагаемая причина
comment:Комментарий:long
answer:Вариант ответа:long""",
    "возражение",
)
group(
    5,
    "agreements",
    "Договорённости",
    """type:Тип:Встреча в офисе|Повторная встреча на объекте|Телефонный звонок|Отправка информации|Подписание договора|Отказ от дальнейшего общения
date:Дата и время:datetime-local
goal:Цель
comment:Комментарий:long
status:Статус:Запланировано|Выполнено|Отменено
result:Результат:long
why:Причина отказа:long?type=Отказ от дальнейшего общения""",
    "договорённость",
)
group(
    5,
    "stages",
    "Схема сделки",
    """name:Этап:Продажа текущей квартиры|Встречная покупка|Расчёты|Подготовка документов
actions:Последовательность действий:long
money:Особенности расчётов
docs:Необходимые документы
deadline:Сроки
comment:Комментарий:long""",
    "этап",
)
group(
    5,
    "meetings",
    "Встречи, звонки и заметки",
    """type:Тип:Первичный звонок|Осмотр квартиры|Встреча на объекте|Встреча в офисе|Повторная встреча|Телефонный звонок|Онлайн-встреча|Переписка|Заметка
date:Дата и время:datetime-local
people:Участники
goal:Цель
content:Содержание:long
impressions:Впечатления:long
objections:Возражения:long
agreements:Договорённости:long
result:Результат:long
actions:Следующие действия:long
comment:Комментарий:long""",
    "встречу",
)
public = "location address area main house repair rooms bath extras items price photos plan agent".split()
labels = {k: v["label"] for k, v in groups.items()} | dict(
    photos="Фотографии",
    plan="Планировка",
    history="История цен",
    tasks="Задачи и напоминания",
    agent="Контакты агента",
    comments="Обсуждение",
)
catalog = dict(
    groups=groups, blocks=blocks, statuses=statuses, public=public, labels=labels
)
if __name__ == "__main__":
    with open("static/schema.json", "w") as f:
        json.dump(catalog, f, ensure_ascii=False)
