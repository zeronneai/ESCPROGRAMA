-- Inventario ciclico: el guante de latex domestico rojo talla S (ESC-GDSRS-S) pasa a la clase A,
-- junto con sus otras tallas M y L. Pega y presiona Run.
update public.inv_abc set clase = 'A' where clave = 'ESC-GDSRS-S';
select clave, clase, grupo, nombre from public.inv_abc where clave like 'ESC-GDSRS-%' order by clave;
