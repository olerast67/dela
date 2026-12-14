package io.github.olerast67.dela;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Строки списка виджета: разделы («Просрочено», дни недели) и задачи. */
public class TasksWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext(), intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0));
    }

    private static final class Item {
        final String header;
        final JSONObject task;
        final boolean overdue;
        /** Строка режима «План». */
        final WidgetPlan.Row plan;
        final boolean now;

        Item(String header, JSONObject task, boolean overdue) {
            this(header, task, overdue, null, false);
        }

        Item(String header, JSONObject task, boolean overdue, WidgetPlan.Row plan, boolean now) {
            this.header = header;
            this.task = task;
            this.overdue = overdue;
            this.plan = plan;
            this.now = now;
        }
    }

    private static final Map<String, Integer> COLORS = new HashMap<>();

    static {
        COLORS.put("gray", 0xFF8A918C);
        COLORS.put("red", 0xFFD1453B);
        COLORS.put("orange", 0xFFE07B1A);
        COLORS.put("yellow", 0xFFC9A227);
        COLORS.put("green", 0xFF2E7D5B);
        COLORS.put("teal", 0xFF1F8A8A);
        COLORS.put("blue", 0xFF3B6FD8);
        COLORS.put("violet", 0xFF7A5BD1);
        COLORS.put("pink", 0xFFC94F8A);
        COLORS.put("brown", 0xFF8A6343);
        COLORS.put("coral", 0xFFE0664A);
        COLORS.put("amber", 0xFFD9921A);
        COLORS.put("sand", 0xFFA8875A);
        COLORS.put("olive", 0xFF6F7D2C);
        COLORS.put("lime", 0xFF7C9E1E);
        COLORS.put("mint", 0xFF2FA37A);
        COLORS.put("cyan", 0xFF1A98BA);
        COLORS.put("sky", 0xFF4D9BE0);
        COLORS.put("indigo", 0xFF4C55C7);
        COLORS.put("purple", 0xFF9B4FC9);
        COLORS.put("plum", 0xFF7D3F6E);
        COLORS.put("magenta", 0xFFC23DB0);
        COLORS.put("rose", 0xFFD9577A);
        COLORS.put("slate", 0xFF5C6F82);
    }

    static String day(int offset) {
        Calendar c = Calendar.getInstance();
        c.add(Calendar.DAY_OF_MONTH, offset);
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(c.getTime());
    }

    private static Calendar parse(String date) {
        Calendar c = Calendar.getInstance();
        try {
            c.setTime(new SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(date));
        } catch (Exception ignored) {
            // дата из снимка всегда в этом формате
        }
        return c;
    }

    static String dayMonth(Context c, String date) {
        Calendar cal = parse(date);
        String month = c.getResources().getStringArray(R.array.months_short)[cal.get(Calendar.MONTH)];
        return c.getString(R.string.day_month, cal.get(Calendar.DAY_OF_MONTH), month);
    }

    static String dateLabel(Context c, String date) {
        if (date.equals(day(0))) return c.getString(R.string.day_today);
        if (date.equals(day(1))) return c.getString(R.string.day_tomorrow);
        if (date.equals(day(-1))) return c.getString(R.string.day_yesterday);
        if (date.compareTo(day(0)) > 0 && date.compareTo(day(6)) <= 0) {
            return c.getResources().getStringArray(R.array.weekdays_short)[parse(date).get(Calendar.DAY_OF_WEEK) - 1];
        }
        return dayMonth(c, date);
    }

    static String dayHeading(Context c, String date) {
        String weekday = c.getResources().getStringArray(R.array.weekdays_long)[parse(date).get(Calendar.DAY_OF_WEEK) - 1];
        String base = dayMonth(c, date) + " · " + weekday;
        if (date.equals(day(0))) return c.getString(R.string.day_today) + " · " + base;
        if (date.equals(day(1))) return c.getString(R.string.day_tomorrow) + " · " + base;
        return base;
    }

    private static final class Factory implements RemoteViewsFactory {
        private final Context context;
        private final int widgetId;
        private final List<Item> items = new ArrayList<>();
        private final Map<String, JSONObject> projects = new HashMap<>();
        private WidgetStore.Config cfg;
        /** Контекст со строками на языке приложения и сам язык для формата времени. */
        private Context res;
        private String lang;
        private boolean dark;
        /** Момент, на который построен план. */
        private long planNow;

        Factory(Context context, int widgetId) {
            this.context = context;
            this.widgetId = widgetId;
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDestroy() {}

        @Override
        public void onDataSetChanged() {
            items.clear();
            projects.clear();
            cfg = WidgetStore.config(context, widgetId);
            dark = WidgetStore.dark(context, cfg);
            res = WidgetStore.localized(context);
            lang = WidgetStore.lang(context);
            JSONObject snap = WidgetStore.snapshot(context);
            if (snap == null || (snap.optBoolean("lock") && cfg.hideWhenLocked)) return;
            JSONArray ps = snap.optJSONArray("projects");
            for (int i = 0; ps != null && i < ps.length(); i++) {
                JSONObject p = ps.optJSONObject(i);
                if (p != null) projects.put(p.optString("id"), p);
            }
            Set<String> done = WidgetStore.completed(context);
            List<JSONObject> tasks = new ArrayList<>();
            JSONArray ts = snap.optJSONArray("tasks");
            for (int i = 0; ts != null && i < ts.length(); i++) {
                JSONObject t = ts.optJSONObject(i);
                if (t != null && !done.contains(t.optString("id"))) tasks.add(t);
            }
            String today = day(0);
            if (WidgetPlan.LIST.equals(cfg.list)) {
                planNow = System.currentTimeMillis();
                WidgetPlan.Plan plan = WidgetPlan.build(context, snap, planNow);
                if (plan != null) for (WidgetPlan.Row r : plan.rows) items.add(new Item(null, r.task, false, r, r == plan.current));
                return;
            }
            if ("today".equals(cfg.list) || "week".equals(cfg.list)) {
                int days = "today".equals(cfg.list) ? 1 : 7;
                String last = day(days - 1);
                List<JSONObject> overdue = new ArrayList<>();
                List<JSONObject> dated = new ArrayList<>();
                for (JSONObject t : tasks) {
                    String d = t.optString("d", "");
                    if (t.isNull("d") || d.isEmpty()) continue;
                    if (d.compareTo(today) < 0) overdue.add(t);
                    else if (d.compareTo(last) <= 0) dated.add(t);
                }
                Collections.sort(overdue, (a, b) -> key(a).compareTo(key(b)));
                Collections.sort(dated, (a, b) -> key(a).compareTo(key(b)));
                if (!overdue.isEmpty()) {
                    items.add(new Item(res.getString(R.string.overdue), null, false));
                    for (JSONObject t : overdue) items.add(new Item(null, t, true));
                }
                String current = null;
                for (JSONObject t : dated) {
                    String d = t.optString("d");
                    if (!d.equals(current) && (days > 1 || !overdue.isEmpty())) items.add(new Item(dayHeading(res, d), null, false));
                    current = d;
                    items.add(new Item(null, t, false));
                }
            } else if (cfg.list.startsWith("project:")) {
                String id = cfg.list.substring(8);
                for (JSONObject t : tasks) if (id.equals(t.optString("p"))) items.add(new Item(null, t, false));
            }
        }

        /** Порядок: дата, задачи со временем раньше задач на весь день, затем приоритет. */
        private static String key(JSONObject t) {
            String time = t.isNull("tm") ? "99:99" : t.optString("tm", "99:99");
            return t.optString("d") + " " + time + " " + t.optInt("pr", 4);
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position >= items.size()) return null;
            Item item = items.get(position);
            int text = dark ? 0xFFEFEAE0 : 0xFF25221C;
            int muted = dark ? 0xFFA49D8F : 0xFF766F63;
            if (item.plan != null) return item.now ? planNowView(item.plan, text, muted) : planRowView(item.plan, text, muted);
            if (item.header != null) {
                RemoteViews h = new RemoteViews(context.getPackageName(), R.layout.widget_section);
                h.setTextViewText(R.id.section_title, item.header);
                h.setTextColor(R.id.section_title, text);
                h.setTextViewTextSize(R.id.section_title, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 15 : 13.5f);
                return h;
            }
            JSONObject t = item.task;
            RemoteViews r = new RemoteViews(context.getPackageName(), cfg.compact ? R.layout.widget_row_compact : R.layout.widget_row);
            r.setTextViewText(R.id.row_title, t.optString("t").isEmpty() ? res.getString(R.string.untitled) : t.optString("t"));
            r.setTextColor(R.id.row_title, text);
            r.setTextViewTextSize(R.id.row_title, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 17.5f : 15.5f);
            int pr = t.optInt("pr", 4);
            r.setImageViewResource(
                R.id.row_check,
                pr == 1 ? R.drawable.widget_check_p1 : pr == 2 ? R.drawable.widget_check_p2 : pr == 3 ? R.drawable.widget_check_p3 : R.drawable.widget_check_p4
            );

            // Срок: в «Сегодня» только время, иначе дата и время; просроченное красным.
            String d = t.isNull("d") ? "" : t.optString("d", "");
            String time = t.isNull("tm") ? "" : WidgetStore.time(lang, t.optString("tm", ""));
            String due;
            if (d.isEmpty()) due = "";
            else if ("today".equals(cfg.list) && d.equals(day(0))) due = time;
            else due = (dateLabel(res, d) + " " + time).trim();
            if (t.optBoolean("r") && !due.isEmpty()) due = due + " ↻";
            r.setTextViewText(R.id.row_due, due);
            r.setTextColor(R.id.row_due, item.overdue ? (dark ? 0xFFF07A68 : 0xFFC8402F) : (dark ? 0xFF6FCF9B : 0xFF2E7D5B));
            r.setViewVisibility(R.id.row_due, due.isEmpty() ? View.GONE : View.VISIBLE);

            JSONObject p = projects.get(t.optString("p"));
            if (p != null && !cfg.list.startsWith("project:")) {
                SpannableString s = new SpannableString("● " + p.optString("name"));
                Integer color = COLORS.get(p.optString("color"));
                s.setSpan(new ForegroundColorSpan(color == null ? 0xFF8A918C : color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                r.setTextViewText(R.id.row_project, s);
                r.setTextColor(R.id.row_project, muted);
                r.setViewVisibility(R.id.row_project, View.VISIBLE);
            } else r.setViewVisibility(R.id.row_project, View.GONE);
            r.setInt(R.id.row_divider, "setBackgroundColor", dark ? 0xFF36332D : 0xFFE6DFD1);

            Intent open = new Intent();
            open.putExtra(TasksWidgetProvider.EXTRA_OP, "open");
            open.putExtra(TasksWidgetProvider.EXTRA_TASK, t.optString("id"));
            r.setOnClickFillInIntent(R.id.row_root, open);
            Intent complete = new Intent();
            complete.putExtra(TasksWidgetProvider.EXTRA_OP, "complete");
            complete.putExtra(TasksWidgetProvider.EXTRA_TASK, t.optString("id"));
            r.setOnClickFillInIntent(R.id.row_check, complete);
            return r;
        }

        /** «25 мин», «1 ч 20 мин» на языке приложения. */
        private String minutes(int m) {
            if (m < 60) return res.getString(R.string.dur_min, m);
            if (m % 60 == 0) return res.getString(R.string.dur_h, m / 60);
            return res.getString(R.string.dur_hm, m / 60, m % 60);
        }

        private String title(WidgetPlan.Row r) {
            return r.title == null || r.title.isEmpty() ? res.getString(R.string.untitled) : r.title;
        }

        /** Кружок «выполнить» у задачи (цвет по приоритету) или метка у события календаря. */
        private void lead(RemoteViews v, WidgetPlan.Row r, int muted) {
            boolean task = r.kind == 't';
            v.setViewVisibility(R.id.row_check, task ? View.VISIBLE : View.GONE);
            v.setViewVisibility(R.id.row_mark, r.kind == 'e' ? View.VISIBLE : View.GONE);
            if (r.kind == 'e') v.setInt(R.id.row_mark, "setColorFilter", muted);
            if (!task) return;
            int pr = r.task.optInt("pr", 4);
            v.setImageViewResource(
                R.id.row_check,
                pr == 1 ? R.drawable.widget_check_p1 : pr == 2 ? R.drawable.widget_check_p2 : pr == 3 ? R.drawable.widget_check_p3 : R.drawable.widget_check_p4
            );
            Intent complete = new Intent();
            complete.putExtra(TasksWidgetProvider.EXTRA_OP, "complete");
            complete.putExtra(TasksWidgetProvider.EXTRA_TASK, r.id());
            v.setOnClickFillInIntent(R.id.row_check, complete);
        }

        /** Нажатие на строку: задача открывается в приложении, дыра — быстрое добавление на её время, событие ничего не делает. */
        private void click(RemoteViews v, WidgetPlan.Row r) {
            Intent i = new Intent();
            if (r.kind == 't') {
                i.putExtra(TasksWidgetProvider.EXTRA_OP, "open");
                i.putExtra(TasksWidgetProvider.EXTRA_TASK, r.id());
            } else if (r.kind == 'f') {
                i.putExtra(TasksWidgetProvider.EXTRA_OP, "add");
                i.putExtra(TasksWidgetProvider.EXTRA_TIME, WidgetPlan.hhmm(r.start));
            } else i.putExtra(TasksWidgetProvider.EXTRA_OP, "none");
            v.setOnClickFillInIntent(R.id.row_root, i);
        }

        private RemoteViews planNowView(WidgetPlan.Row r, int text, int muted) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_plan_now);
            v.setInt(R.id.row_root, "setBackgroundResource", dark ? R.drawable.widget_plan_now_dark : R.drawable.widget_plan_now_light);
            v.setTextViewText(R.id.row_title, title(r));
            v.setTextColor(R.id.row_title, r.kind == 'e' ? muted : text);
            v.setTextViewTextSize(R.id.row_title, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 18 : 16);
            if (cfg.compact) v.setViewPadding(R.id.row_root, 0, dp(6), dp(12), dp(6));
            int nm = WidgetPlan.minuteOf(planNow);
            int total = Math.max(1, r.end - r.start);
            int elapsed = Math.max(0, Math.min(total, nm - r.start));
            v.setViewVisibility(R.id.row_progress_dark, dark ? View.VISIBLE : View.GONE);
            v.setViewVisibility(R.id.row_progress_light, dark ? View.GONE : View.VISIBLE);
            v.setProgressBar(dark ? R.id.row_progress_dark : R.id.row_progress_light, total, elapsed, false);
            v.setTextViewText(R.id.row_left, res.getString(R.string.plan_left, minutes(Math.max(1, r.end - nm))));
            v.setTextColor(R.id.row_left, dark ? 0xFF6FCF9B : 0xFF2E7D5B);
            v.setTextViewTextSize(R.id.row_left, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 14.5f : 13);
            lead(v, r, muted);
            click(v, r);
            return v;
        }

        private RemoteViews planRowView(WidgetPlan.Row r, int text, int muted) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_plan_row);
            int accent = dark ? 0xFF6FCF9B : 0xFF2E7D5B;
            int nm = WidgetPlan.minuteOf(planNow);
            if (r.kind == 'f') {
                // Дыра: время не показывается, текст «свободно N мин»; идущая сейчас — сколько осталось.
                v.setTextViewText(R.id.row_time, "");
                v.setViewVisibility(R.id.row_check, View.GONE);
                v.setViewVisibility(R.id.row_mark, View.GONE);
                v.setTextViewText(R.id.row_title, res.getString(R.string.plan_free, minutes(r.end - Math.max(r.start, nm))));
                v.setTextColor(R.id.row_title, accent);
                v.setTextViewTextSize(R.id.row_title, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 15.5f : 14);
            } else {
                v.setTextViewText(R.id.row_time, WidgetStore.time(lang, WidgetPlan.hhmm(r.start)));
                v.setTextViewText(R.id.row_title, title(r));
                v.setTextColor(R.id.row_title, r.kind == 'e' ? muted : text);
                v.setTextViewTextSize(R.id.row_title, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 17.5f : 15.5f);
                lead(v, r, muted);
            }
            v.setTextColor(R.id.row_time, muted);
            v.setTextViewTextSize(R.id.row_time, TypedValue.COMPLEX_UNIT_SP, cfg.large ? 15 : 13.5f);
            v.setInt(R.id.row_title, "setMaxLines", cfg.compact ? 1 : 2);
            if (cfg.compact) v.setViewPadding(R.id.row_root, dp(16), dp(3), dp(14), dp(3));
            v.setInt(R.id.row_divider, "setBackgroundColor", dark ? 0xFF36332D : 0xFFE6DFD1);
            click(v, r);
            return v;
        }

        private int dp(int v) {
            return Math.round(v * context.getResources().getDisplayMetrics().density);
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 5;
        }

        @Override
        public long getItemId(int position) {
            Item item = items.get(position);
            if (item.plan != null) return (item.plan.kind + item.plan.id() + item.plan.start + ":" + item.plan.title + (item.now ? "n" : "")).hashCode();
            return item.task != null ? item.task.optString("id").hashCode() : ("h" + item.header).hashCode();
        }

        @Override
        public boolean hasStableIds() {
            return true;
        }
    }
}
