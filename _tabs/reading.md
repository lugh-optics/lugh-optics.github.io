---
icon: fas fa-book
order: 5
---

{% assign notes = site.categories["Book Notes"] %}
{% if notes and notes.size > 0 %}
<ul class="list-unstyled">
  {% for post in notes %}
  <li class="mb-3">
    <a href="{{ post.url | relative_url }}"><strong>{{ post.title }}</strong></a><br>
    <small class="text-muted">{{ post.date | date: "%b %-d, %Y" }}</small>
  </li>
  {% endfor %}
</ul>
{% else %}
Book notes are on the way.
{% endif %}
